import { getIssue } from "./jira";
import { rankedBacklog, rankIssues } from "./insights";
import { unplannedProblems } from "./problems";
import type { IssueInsight } from "./types";

// Rovo actions. The Happy Morse agent uses all of them, and they are also exposed as MCP tools
// (rovo:mcp) so other agents can use them. Each returns compact JSON the model can quote from. The
// Jira context Rovo passes (issue, project, account) is trusted over inputs the model fills in.

type ActionPayload = {
  [input: string]: unknown;
  context?: { accountId?: string; cloudId?: string; jira?: { issueKey?: string; issueId?: string; projectKey?: string } };
};

function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function compactIssue(item: IssueInsight, rank?: number) {
  return {
    ...(rank === undefined ? {} : { rank }),
    key: item.key,
    summary: item.summary,
    status: item.status,
    url: item.url,
    impactScore: item.score?.score ?? 0,
    customers: item.score?.accountCount ?? 0,
    reports: item.score?.feedbackCount ?? 0,
    arr: item.score?.arrLabel ?? null,
    trend: item.score?.trend ?? null,
    why: item.score?.explanation ?? ["No customer reports matched to this issue yet"],
    evidenceStrength: item.health?.strength ?? null,
    customerProblems: item.problems.map((problem) => problem.title),
  };
}

function failure(error: unknown) {
  return { error: error instanceof Error ? error.message : "Happy Morse could not complete this." };
}

export async function rankBacklogAction(payload: ActionPayload) {
  try {
    const projectKey = str(payload.projectKey) || payload.context?.jira?.projectKey || null;
    const limit = Math.min(Math.max(Number(payload.limit) || 10, 1), 25);
    const ranked = await rankedBacklog("user", projectKey, 100);
    return {
      project: projectKey ?? "all projects",
      method: "Impact score 0-100 from customer reach (35%), ARR (30%), severity (20%) and recency (15%), adjusted for trend.",
      issues: ranked.slice(0, limit).map((item, index) => compactIssue(item, index + 1)),
    };
  } catch (error) {
    return failure(error);
  }
}

export async function issueEvidenceAction(payload: ActionPayload) {
  try {
    const key = str(payload.issueKey) || payload.context?.jira?.issueKey || payload.context?.jira?.issueId || "";
    if (!key) return { error: "Name the Jira issue, for example PROJ-12." };
    const issue = await getIssue("user", key);
    const [insight] = await rankIssues([issue]);
    return {
      ...compactIssue(insight!),
      evidenceFindings: insight!.health?.findings.map((finding) => `${finding.title}. ${finding.detail}`) ?? [],
      quotes: insight!.quotes.map((quote) => ({ key: quote.key, company: quote.company, segment: quote.segment, arr: quote.arrLabel, date: quote.occurredAt, text: quote.text })),
    };
  } catch (error) {
    return failure(error);
  }
}

export async function unplannedProblemsAction(payload: ActionPayload) {
  try {
    const limit = Math.min(Math.max(Number(payload.limit) || 5, 1), 15);
    const problems = await unplannedProblems(limit);
    return {
      note: "Customer problems found in feedback that no Jira issue covers yet.",
      problems: problems.map((problem) => ({
        problemId: problem.id,
        title: problem.title,
        problem: problem.problemStatement,
        impactScore: problem.score?.score ?? 0,
        customers: problem.score?.accountCount ?? 0,
        arr: problem.score?.arrLabel ?? null,
        why: problem.score?.explanation ?? [],
        evidenceStrength: problem.health?.strength ?? null,
        quote: problem.quotes[0] ? `${problem.quotes[0].company}: ${problem.quotes[0].text}` : null,
      })),
    };
  } catch (error) {
    return failure(error);
  }
}

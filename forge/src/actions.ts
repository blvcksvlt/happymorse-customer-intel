import { api } from "./backend";
import { runChallenge } from "./challenge";
import { getIssue } from "./jira";
import { rankedBacklog, rankIssues } from "./insights";
import { ChallengeRequired, createIssueForProblem, problemSubject, problemView, unplannedProblems } from "./problems";
import type { ChallengeRecord, IssueInsight } from "./types";

// Rovo actions. The Happy Morse agent uses all of them; the GET ones are also exposed as MCP tools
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

function compactChallenge(record: ChallengeRecord) {
  return {
    evidenceFingerprint: record.fingerprint,
    evidenceStrength: record.health.strength,
    evidenceSummary: record.health.summary,
    ruleFindings: record.health.findings.map((finding) => `${finding.level === "caution" ? "Caution" : "Note"}: ${finding.title}. ${finding.detail}`),
    caseAgainst: record.counterCase?.caseAgainst ?? null,
    risks: record.counterCase?.risks ?? [],
    questionsToAnswerFirst: record.counterCase?.questions ?? [],
    whatWouldChangeIt: record.counterCase?.whatWouldChangeIt ?? null,
    evidenceIsStrong: record.counterCase?.evidenceIsStrong ?? null,
    aiStatus: record.aiStatus,
    note: "Show the PM the rule findings and the case against committing. Never decide for them.",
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

export async function challengeIssueAction(payload: ActionPayload) {
  try {
    const key = str(payload.issueKey) || payload.context?.jira?.issueKey || payload.context?.jira?.issueId || "";
    if (!key) return { error: "Name the Jira issue, for example PROJ-12." };
    const issue = await getIssue("user", key);
    const [evidence] = await api.issueEvidence([issue.id]);
    const record = await runChallenge(`issue:${issue.id}`, { title: issue.summary, description: issue.description, evidence: evidence?.evidence ?? [] });
    return { issue: issue.key, ...compactChallenge(record) };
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

export async function challengeProblemAction(payload: ActionPayload) {
  try {
    const opportunityId = str(payload.problemId);
    if (!/^[0-9a-f-]{36}$/i.test(opportunityId)) return { error: "Use a problemId from the list of customer problems." };
    const { problem, evidence } = await api.problem(opportunityId);
    const record = await runChallenge(problemSubject(problem.id), { title: problem.title, description: `${problem.problemStatement}\n\n${problem.summary}`, evidence });
    const view = problemView(problem, evidence);
    return { problemId: problem.id, title: problem.title, impactScore: view.score?.score ?? 0, ...compactChallenge(record) };
  } catch (error) {
    return failure(error);
  }
}

export async function createIssueForProblemAction(payload: ActionPayload) {
  try {
    const opportunityId = str(payload.problemId);
    const projectKey = str(payload.projectKey) || payload.context?.jira?.projectKey || "";
    if (!projectKey) return { error: "Which Jira project should the issue go in?" };
    const result = await createIssueForProblem("user", {
      opportunityId, projectKey, accountId: payload.context?.accountId ?? null, challengeFingerprint: str(payload.challengeFingerprint) || null,
    });
    return result.created ? { created: result.key, url: result.url } : { alreadyExists: result.key, url: result.url };
  } catch (error) {
    if (error instanceof ChallengeRequired) {
      return { error: error.message, nextStep: "Call the challenge-customer-problem action, show the PM its findings, and ask them to confirm they weighed them. Then pass its evidenceFingerprint as challengeFingerprint." };
    }
    return failure(error);
  }
}

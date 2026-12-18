import Resolver from "@forge/resolver";
import { Queue } from "@forge/events";
import { api } from "./backend";
import { acknowledgeChallenge, latestChallenge, runChallenge } from "./challenge";
import { feedbackRows } from "./csv";
import { demoStatus } from "./demo";
import { getIssue, listProjects, siteUrl } from "./jira";
import { insightFor, rankedBacklog } from "./insights";
import { commentChallengeOnIssue, createIssueForProblem, problemSubject, problemView, unplannedProblems } from "./problems";
import { getSettings, saveSettings } from "./sync";

// Functions behind the issue panel, the ranked backlog page and the admin page (src/frontend).
export const jobs = new Queue({ key: "happymorse-jobs" });

const resolver = new Resolver();

type Context = { accountId?: string; extension?: { issue?: { id?: string; key?: string }; project?: { key?: string; id?: string } } };

function issueIdFrom(context: Context, payload: Record<string, unknown>) {
  const id = context.extension?.issue?.id ?? (typeof payload.issueId === "string" ? payload.issueId : "");
  if (!id) throw new Error("No Jira issue in this view.");
  return id;
}

function errorResult(error: unknown) {
  return { error: error instanceof Error ? error.message : "Something went wrong. Try again." };
}

async function issueEvidence(issueId: string) {
  const [issue, evidence, base] = await Promise.all([getIssue("user", issueId), api.issueEvidence([issueId]), siteUrl()]);
  return { issue, record: evidence[0], insight: insightFor(issue, base, evidence[0]) };
}

resolver.define("getIssueInsight", async ({ payload, context }) => {
  try {
    const issueId = issueIdFrom(context as Context, payload);
    const { insight } = await issueEvidence(issueId);
    const challenge = await latestChallenge(`issue:${issueId}`);
    return { insight, challenge: challenge && challenge.fingerprint === insight.fingerprint ? challenge : null };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("runIssueChallenge", async ({ payload, context }) => {
  try {
    const issueId = issueIdFrom(context as Context, payload);
    const { issue, record } = await issueEvidence(issueId);
    return { challenge: await runChallenge(`issue:${issueId}`, { title: issue.summary, description: issue.description, evidence: record?.evidence ?? [] }) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("acknowledgeIssueChallenge", async ({ payload, context }) => {
  try {
    const issueId = issueIdFrom(context as Context, payload);
    const record = await acknowledgeChallenge(`issue:${issueId}`, String(payload.fingerprint ?? ""), (context as Context).accountId ?? null);
    if (payload.comment !== false) await commentChallengeOnIssue("user", issueId, record);
    return { challenge: record };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getRankedBacklog", async ({ payload, context }) => {
  try {
    const projectKey = (context as Context).extension?.project?.key ?? (typeof payload.projectKey === "string" ? payload.projectKey : null);
    const [issues, problems, status] = await Promise.all([rankedBacklog("user", projectKey, 100), unplannedProblems(15), api.status()]);
    return { projectKey, issues, problems, status };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("runProblemChallenge", async ({ payload }) => {
  try {
    const opportunityId = String(payload.opportunityId ?? "");
    const { problem, evidence } = await api.problem(opportunityId);
    const challenge = await runChallenge(problemSubject(problem.id), { title: problem.title, description: `${problem.problemStatement}\n\n${problem.summary}`, evidence });
    return { challenge, problem: problemView(problem, evidence) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("acknowledgeProblemChallenge", async ({ payload, context }) => {
  try {
    const record = await acknowledgeChallenge(problemSubject(String(payload.opportunityId ?? "")), String(payload.fingerprint ?? ""), (context as Context).accountId ?? null);
    return { challenge: record };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("createIssueForProblem", async ({ payload, context }) => {
  try {
    const projectKey = (context as Context).extension?.project?.key ?? String(payload.projectKey ?? "");
    if (!projectKey) throw new Error("Choose a Jira project first.");
    return await createIssueForProblem("user", { opportunityId: String(payload.opportunityId ?? ""), projectKey, accountId: (context as Context).accountId ?? null });
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getAdminState", async () => {
  try {
    const [status, settings, projects, demo] = await Promise.all([api.status(), getSettings(), listProjects("user"), demoStatus()]);
    return { status, settings, projects, demo };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("saveSettings", async ({ payload }) => {
  try {
    const projectKeys = Array.isArray(payload.projectKeys) ? payload.projectKeys.map(String) : [];
    const settings = await saveSettings({ projectKeys });
    await jobs.push({ body: { kind: "full-sync" } });
    return { settings };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("syncNow", async () => {
  try {
    await jobs.push({ body: { kind: "full-sync" } });
    return { queued: true };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("loadDemo", async ({ payload }) => {
  try {
    const projectKey = String(payload.projectKey ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(projectKey)) throw new Error("Choose the Jira project for the demo backlog.");
    const current = await demoStatus();
    if (current.state === "running" && Date.now() - new Date(current.updatedAt).getTime() < 10 * 60_000) return { demo: current };
    await jobs.push({ body: { kind: "demo", projectKey } });
    return { demo: { ...current, state: "running", projectKey, created: 0, error: null } };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getDemoStatus", async () => ({ demo: await demoStatus() }));

resolver.define("importFeedback", async ({ payload }) => {
  try {
    const rows = feedbackRows(String(payload.csv ?? ""));
    if (rows.length === 0) throw new Error("No rows found. The first line must name the columns, for example feedbackText,customerName,company,source,date.");
    if (rows.length > 500) throw new Error("Import at most 500 rows at a time.");
    return await api.importFeedback(rows);
  } catch (error) {
    return errorResult(error);
  }
});

export const handler = resolver.getDefinitions();

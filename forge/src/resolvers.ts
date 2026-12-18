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
import { workspace } from "./backend";
import { actingUser } from "./people";
import { boundContext, inboxChat, pickQuickDecisions, type ChatTurn } from "./inbox-agent";
import { markdownToAdf, upsertComment } from "./jira";
import { getJob, newJobId, setJob, slowActions, type RemoteTask } from "./remote-jobs";
import { artifactInJira, publishPlanToJira, updateArtifactInJira, type ReviewedPlan } from "./delivery";
import { getIntakeSettings, intakeStatus, saveIntakeSettings } from "./intake";
import type { WorkflowAction } from "./shared/contracts";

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

// ── The Happy Morse app page (src/frontend/app): the full workspace, as in the web app ──

async function startJob(task: RemoteTask) {
  const jobId = newJobId();
  await setJob(jobId, { state: "running", result: null, error: null });
  await jobs.push({ body: { kind: "remote", jobId, task } });
  return { jobId };
}

resolver.define("getWorkspace", async ({ context }) => {
  try {
    const [snapshot, site, user] = await Promise.all([workspace.snapshot(), siteUrl(), actingUser((context as Context).accountId)]);
    return { snapshot, siteUrl: site, user };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("runAction", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    const body = payload.body as WorkflowAction;
    if (!body || typeof body !== "object" || typeof body.action !== "string") throw new Error("Nothing to do.");
    if (body.action === "push-jira-evidence") {
      // Posted as the person, so Jira shows who shared it and checks they may comment.
      const issueKey = String(payload.issueKey ?? "").trim();
      const comment = String(payload.comment ?? "").trim();
      if (!issueKey || !comment) throw new Error("This Jira issue could not be found.");
      if (!user.admin) throw new Error("Only a Jira administrator can share evidence on issues.");
      const posted = await upsertComment("user", issueKey, markdownToAdf(comment), "Customer evidence (Happy Morse)");
      return { result: { ...(await workspace.action({ ...body, commentId: posted.id }, user) as object), updated: posted.updated } };
    }
    if (slowActions.has(body.action)) return await startJob({ type: "action", action: body, user });
    return { result: await workspace.action(body, user) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getJob", async ({ payload }) => {
  const job = await getJob(String(payload.jobId ?? ""));
  return job ? { job } : { error: "This task was not found. Try again." };
});

resolver.define("startChallenge", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can decide on customer problems.");
    return await startJob({ type: "challenge", opportunityId: String(payload.opportunityId ?? ""), user });
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("acknowledgeProblemChallengeV2", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    return { challenge: await workspace.acknowledgeChallenge(String(payload.challengeId ?? ""), user) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("startDeliveryPlan", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can send work to Jira.");
    const entityType = payload.entityType === "artifact" ? "artifact" : "opportunity";
    return await startJob({ type: "delivery-plan", entityType, entityId: String(payload.entityId ?? ""), user });
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("publishDelivery", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can send work to Jira.");
    const projectKey = String(payload.projectKey ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(projectKey)) throw new Error("Choose the Jira project for this work.");
    const plan = payload.plan as ReviewedPlan;
    if (!plan?.parent?.title || !Array.isArray(plan.children)) throw new Error("Review the plan first.");
    const entityType = payload.entityType === "artifact" ? "artifact" : "opportunity";
    const version = Number(payload.version);
    return await publishPlanToJira("user", user, { entityType, entityId: String(payload.entityId ?? ""), projectKey, plan, ...(Number.isInteger(version) && version > 0 ? { version } : {}) });
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("artifactJira", async ({ payload }) => {
  try {
    return { jira: await artifactInJira(String(payload.artifactId ?? "")) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("updateArtifactOnJira", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can update work in Jira.");
    const version = Number(payload.version);
    if (!Number.isInteger(version) || version < 1) throw new Error("Refresh the page and try again.");
    return { jira: await updateArtifactInJira("user", { artifactId: String(payload.artifactId ?? ""), version, title: String(payload.title ?? "Document"), content: String(payload.content ?? "") }) };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("artifactDownload", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    const format = payload.format === "doc" || payload.format === "pdf" ? payload.format : "md";
    return await workspace.artifactDownload(String(payload.artifactId ?? ""), format, user);
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getProjects", async () => {
  try {
    return { projects: await listProjects("user") };
  } catch (error) {
    return errorResult(error);
  }
});

// ── Decision Inbox agent (app page) ──

resolver.define("pickQuickDecisions", async ({ payload }) => {
  try {
    return await pickQuickDecisions(boundContext(payload.context));
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("inboxChat", async ({ payload }) => {
  try {
    const message = String(payload.message ?? "").trim();
    if (!message) throw new Error("Type a question first.");
    const history = (Array.isArray(payload.history) ? payload.history : [])
      .filter((turn: ChatTurn) => turn && (turn.role === "user" || turn.role === "assistant") && typeof turn.content === "string") as ChatTurn[];
    return await inboxChat(boundContext(payload.context), history, message);
  } catch (error) {
    return errorResult(error);
  }
});

// ── Backlog sync (app page) ──

resolver.define("getBacklogSync", async () => {
  try {
    const [settings, projects, status] = await Promise.all([getSettings(), listProjects("user"), api.status()]);
    return { settings, projects: projects.filter((project) => project.projectTypeKey !== "service_desk"), lastSyncAt: status.lastBacklogSyncAt ?? null };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("syncBacklog", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only Jira administrators can change which projects Happy Morse reads.");
    const projectKeys = Array.isArray(payload.projectKeys) ? payload.projectKeys.map(String) : [];
    const settings = await saveSettings({ projectKeys });
    await jobs.push({ body: { kind: "full-sync" } });
    return { settings };
  } catch (error) {
    return errorResult(error);
  }
});

// ── Customer feedback sources (admin page) ──

resolver.define("getIntake", async () => {
  try {
    const [settings, status, projects] = await Promise.all([getIntakeSettings(), intakeStatus(), listProjects("user")]);
    return { settings, status, serviceProjects: projects.filter((project) => project.projectTypeKey === "service_desk") };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("saveIntake", async ({ payload }) => {
  try {
    const serviceProjects = Array.isArray(payload.serviceProjects) ? payload.serviceProjects.map(String) : [];
    const settings = await saveIntakeSettings({ serviceProjects });
    await jobs.push({ body: { kind: "intake-backfill" } });
    return { settings, status: { ...(await intakeStatus()), state: "running" } };
  } catch (error) {
    return errorResult(error);
  }
});

export const handler = resolver.getDefinitions();

import Resolver from "@forge/resolver";
import { Queue } from "@forge/events";
import { api } from "./backend";
import { demoStatus, resetDemoStatus } from "./demo";
import { createOptions, getIssue, listProjects, siteUrl } from "./jira";
import type { CreateChoices } from "./create-options";
import { insightFor } from "./insights";
import { getSettings, resetBacklog, saveSettings } from "./sync";
import { workspace } from "./backend";
import { actingUser } from "./people";
import { boundContext, inboxChat, type ChatTurn } from "./inbox-agent";
import { getJob, newJobId, setJob, slowActions, type RemoteTask } from "./remote-jobs";
import { artifactInJira, attachArtifactToIssue, publishPlanToJira, updateArtifactInJira, type ReviewedPlan } from "./delivery";
import { finishSetup, getIntakeSettings, intakeStatus, resetIntake, saveIntakeSettings, setupDone } from "./intake";
import type { WorkflowAction } from "./shared/contracts";

// Functions behind the Happy Morse app page and the issue panel (src/frontend).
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

async function requireAdmin(context: Context, message: string) {
  const user = await actingUser(context.accountId);
  if (!user.admin) throw new Error(message);
  return user;
}

async function issueEvidence(issueId: string) {
  const [issue, evidence, base] = await Promise.all([getIssue("user", issueId), api.issueEvidence([issueId]), siteUrl()]);
  return { issue, record: evidence[0], insight: insightFor(issue, base, evidence[0]) };
}

resolver.define("getIssueInsight", async ({ payload, context }) => {
  try {
    const { insight } = await issueEvidence(issueIdFrom(context as Context, payload));
    return { insight };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("loadDemo", async ({ payload, context }) => {
  try {
    await requireAdmin(context as Context, "Only Jira administrators can load sample data.");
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

// ── The Happy Morse app page (src/frontend/app): the full workspace, as in the web app ──

async function startJob(task: RemoteTask) {
  const jobId = newJobId();
  await setJob(jobId, { state: "running", result: null, error: null });
  await jobs.push({ body: { kind: "remote", jobId, task } });
  return { jobId };
}

resolver.define("getWorkspace", async ({ context }) => {
  try {
    const [snapshot, site, user, setup] = await Promise.all([workspace.snapshot(), siteUrl(), actingUser((context as Context).accountId), setupDone()]);
    return { snapshot, siteUrl: site, user, setupDone: setup };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("runAction", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    const body = payload.body as WorkflowAction;
    if (!body || typeof body !== "object" || typeof body.action !== "string") throw new Error("Nothing to do.");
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

resolver.define("startDeliveryPlan", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can send work to Jira.");
    const entityType = payload.entityType === "artifact" ? "artifact" : "opportunity";
    const document = readDocument(payload.document);
    return await startJob({ type: "delivery-plan", entityType, entityId: String(payload.entityId ?? ""), user, ...(document ? { document } : {}) });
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
    return await publishPlanToJira("user", user, { entityType, entityId: String(payload.entityId ?? ""), projectKey, plan, choices: readChoices(payload.choices), attach: readDocument(payload.attach), ...(Number.isInteger(version) && version > 0 ? { version } : {}) });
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

resolver.define("attachArtifactToIssue", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    if (!user.admin) throw new Error("Only a Jira administrator can update work in Jira.");
    const issueKey = String(payload.issueKey ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)) throw new Error("That Jira issue couldn’t be found.");
    const version = Number(payload.version);
    await attachArtifactToIssue("user", { issueKey, title: String(payload.title ?? "Document"), version: Number.isInteger(version) && version > 0 ? version : 1, content: String(payload.content ?? "") });
    return { ok: true };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("artifactDownload", async ({ payload, context }) => {
  try {
    const user = await actingUser((context as Context).accountId);
    const format = payload.format === "doc" ? "doc" : "pdf";
    return await workspace.artifactDownload(String(payload.artifactId ?? ""), format, user);
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("getCreateOptions", async ({ payload }) => {
  try {
    const projectKey = String(payload.projectKey ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(projectKey)) throw new Error("Choose a Jira project.");
    return { options: await createOptions("user", projectKey) };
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

// ── Settings (app page) ──

resolver.define("getIntake", async ({ context }) => {
  try {
    await requireAdmin(context as Context, "Only Jira administrators can change where feedback comes from.");
    const [settings, status, projects, site] = await Promise.all([getIntakeSettings(), intakeStatus(), listProjects("user"), siteUrl()]);
    return {
      settings, status, siteUrl: site,
      serviceProjects: projects.filter((project) => project.projectTypeKey === "service_desk"),
      otherProjects: projects.filter((project) => project.projectTypeKey !== "service_desk"),
    };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("saveIntake", async ({ payload, context }) => {
  try {
    await requireAdmin(context as Context, "Only Jira administrators can change where feedback comes from.");
    const settings = await saveIntakeSettings({ serviceProjects: payload.serviceProjects as string[], feedbackProjects: payload.feedbackProjects as string[] });
    await jobs.push({ body: { kind: "intake-backfill" } });
    return { settings, status: { ...(await intakeStatus()), state: "running" } };
  } catch (error) {
    return errorResult(error);
  }
});

resolver.define("finishSetup", async ({ context }) => {
  try {
    await requireAdmin(context as Context, "Only Jira administrators can set up Happy Morse.");
    await finishSetup();
    return { done: true };
  } catch (error) {
    return errorResult(error);
  }
});

// Removes everything Happy Morse stored for this site and opens Get started again. Jira issues are untouched.
resolver.define("clearWorkspace", async ({ context }) => {
  try {
    const user = await requireAdmin(context as Context, "Only Jira administrators can clear Happy Morse data.");
    await resetBacklog();
    await workspace.clear(user);
    await Promise.all([resetIntake(), resetDemoStatus()]);
    return { cleared: true };
  } catch (error) {
    return errorResult(error);
  }
});

export const handler = resolver.getDefinitions();

/** The PM's choices in Create Jira work, keeping only well-formed values. */
function readChoices(raw: unknown): CreateChoices {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value) ? value : undefined;
  const sprintId = Number(input.sprintId);
  const choices: CreateChoices = {
    topTypeId: text(input.topTypeId, /^\d+$/),
    parentKey: text(input.parentKey, /^[A-Z][A-Z0-9_]+-\d+$/),
    priority: text(input.priority, /^[^\n]{1,60}$/),
    assigneeId: text(input.assigneeId, /^[\w:-]{1,128}$/),
    sprintId: Number.isInteger(sprintId) && sprintId > 0 ? sprintId : undefined,
    componentIds: Array.isArray(input.componentIds) ? input.componentIds.filter((id): id is string => typeof id === "string" && /^\d+$/.test(id)) : undefined,
    labels: Array.isArray(input.labels) ? input.labels.filter((label): label is string => typeof label === "string" && /^\S{1,255}$/.test(label)) : undefined,
  };
  return Object.fromEntries(Object.entries(choices).filter(([, value]) => value !== undefined)) as CreateChoices;
}

/** A document version picked in Create Jira work: which document, and which of its versions. */
function readDocument(raw: unknown) {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const version = Number(input.version);
  const id = typeof input.id === "string" && /^[0-9a-f-]{36}$/i.test(input.id) ? input.id : "";
  return id && Number.isInteger(version) && version > 0 ? { id, version } : undefined;
}

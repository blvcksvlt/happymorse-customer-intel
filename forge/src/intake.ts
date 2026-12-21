import { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { workspace, type JiraFeedbackItem } from "./backend";
import { adfToText, jira, siteUrl } from "./jira";
import type { JiraIssueRecord } from "./types";
import { cleanIntakeSettings, feedbackChannel, feedbackLabel, type IntakeSettings } from "./intake-rules";
export { feedbackChannel, type IntakeSettings } from "./intake-rules";

// Customer feedback that arrives in Jira becomes Happy Morse feedback: requests in the Jira Service
// Management projects the admin picks, every issue in the feedback projects they pick, and issues of the "Customer feedback" type (or labelled
// customer-feedback) in any project, including ones created from a Jira form. These are reports, not
// work, so they are kept out of the backlog sync.

export type IntakeStatus = { state: "idle" | "running" | "done" | "failed"; sent: number; found: number; error: string | null; updatedAt: string };

export async function getIntakeSettings(): Promise<Required<IntakeSettings>> {
  return cleanIntakeSettings((await kvs.get<IntakeSettings>("intake-settings")) ?? {});
}

export async function saveIntakeSettings(settings: Partial<IntakeSettings>) {
  const clean = cleanIntakeSettings(settings);
  await kvs.set("intake-settings", clean);
  return clean;
}

/** Whether an admin finished or skipped the Get started setup. */
export async function setupDone() {
  return Boolean(await kvs.get<boolean>("setup-done"));
}

export async function finishSetup() {
  await kvs.set("setup-done", true);
}

/** Forget where feedback comes from and that setup was done, so Get started opens again. */
export async function resetIntake() {
  await Promise.all(["intake-settings", "intake-status", "setup-done"].map((key) => kvs.delete(key)));
}

export async function intakeStatus(): Promise<IntakeStatus> {
  return (await kvs.get<IntakeStatus>("intake-status")) ?? { state: "idle", sent: 0, found: 0, error: null, updatedAt: new Date().toISOString() };
}

async function setIntakeStatus(status: Omit<IntakeStatus, "updatedAt">) {
  await kvs.set("intake-status", { ...status, updatedAt: new Date().toISOString() });
}

export function isFeedbackRecord(issue: JiraIssueRecord, settings: IntakeSettings) {
  return feedbackChannel(issue, settings) !== null;
}

type RawFeedbackIssue = {
  id: string;
  key: string;
  fields: Record<string, unknown> & {
    summary?: string;
    description?: unknown;
    issuetype?: { name?: string };
    project?: { key?: string };
    reporter?: { displayName?: string; emailAddress?: string } | null;
    created?: string;
    labels?: string[];
  };
};

/** The Service Management "Organizations" field, whose ID differs per site. Empty when the site has none. */
async function organizationsField(): Promise<string> {
  const cached = await kvs.get<string>("jsm-organizations-field");
  if (cached !== undefined && cached !== null) return cached;
  const fields = await jira<Array<{ id: string; schema?: { custom?: string } }>>("app", route`/rest/api/3/field`).catch(() => []);
  const id = fields.find((field) => field.schema?.custom === "com.atlassian.servicedesk:sd-customer-organizations")?.id ?? "";
  await kvs.set("jsm-organizations-field", id);
  return id;
}

async function fieldList() {
  const org = await organizationsField();
  return ["summary", "description", "issuetype", "project", "reporter", "created", "labels", ...(org ? [org] : [])];
}

async function toFeedback(raw: RawFeedbackIssue, channel: JiraFeedbackItem["channel"], base: string): Promise<JiraFeedbackItem> {
  const org = await organizationsField();
  const organizations = org ? raw.fields[org] as Array<{ name?: string }> | null | undefined : null;
  return {
    issueId: raw.id,
    key: raw.key,
    channel,
    summary: (raw.fields.summary ?? "").slice(0, 300),
    description: adfToText(raw.fields.description).replace(/\n{3,}/g, "\n\n").trim().slice(0, 19_000),
    reporterName: raw.fields.reporter?.displayName ?? "",
    reporterEmail: raw.fields.reporter?.emailAddress ?? "",
    company: organizations?.find((item) => item?.name)?.name ?? "",
    created: raw.fields.created ?? "",
    url: base ? `${base}/browse/${raw.key}` : "",
  };
}

function channelOf(raw: RawFeedbackIssue, settings: IntakeSettings) {
  return feedbackChannel({ projectKey: raw.fields.project?.key ?? "", issueType: raw.fields.issuetype?.name ?? "", labels: raw.fields.labels ?? [] }, settings);
}

async function send(items: JiraFeedbackItem[]) {
  let sent = 0;
  for (let index = 0; index < items.length; index += 50) {
    const batch = items.slice(index, index + 50);
    if (batch.length === 0) break;
    await workspace.feedbackIntake(batch);
    sent += batch.length;
  }
  return sent;
}

/** One issue was created or changed: send it if it is customer feedback. Returns true when it was. */
export async function intakeIssue(issueId: string) {
  const settings = await getIntakeSettings();
  const fields = await fieldList();
  const raw = await jira<RawFeedbackIssue>("app", route`/rest/api/3/issue/${issueId}?fields=${fields.join(",")}`);
  const channel = channelOf(raw, settings);
  if (!channel) return false;
  await send([await toFeedback(raw, channel, await siteUrl())]);
  return true;
}

async function search(jql: string, limit: number) {
  const fields = await fieldList();
  const issues: RawFeedbackIssue[] = [];
  let nextPageToken: string | undefined;
  while (issues.length < limit) {
    const page = await jira<{ issues: RawFeedbackIssue[]; nextPageToken?: string; isLast?: boolean }>("app", route`/rest/api/3/search/jql`, {
      method: "POST",
      body: { jql, fields, maxResults: Math.min(100, limit - issues.length), ...(nextPageToken ? { nextPageToken } : {}) },
    });
    issues.push(...page.issues);
    if (page.isLast !== false || !page.nextPageToken || page.issues.length === 0) break;
    nextPageToken = page.nextPageToken;
  }
  return issues;
}

/** Imports the last year of customer feedback already in Jira (at most 500 reports per source). */
export async function backfillFeedback() {
  await setIntakeStatus({ state: "running", sent: 0, found: 0, error: null });
  try {
    const settings = await getIntakeSettings();
    const base = await siteUrl();
    const queries = [
      ...[settings.serviceProjects, settings.feedbackProjects].filter((keys) => keys.length)
        .map((keys) => `project in (${keys.map((key) => `"${key}"`).join(", ")}) AND created >= -365d ORDER BY created DESC`),
      // A site without the issue type rejects this query; the label query still runs.
      `issuetype = "Customer feedback" AND created >= -365d ORDER BY created DESC`,
      `labels = "${feedbackLabel}" AND created >= -365d ORDER BY created DESC`,
    ];
    const seen = new Map<string, JiraFeedbackItem>();
    for (const jql of queries) {
      const issues = await search(jql, 500).catch(() => [] as RawFeedbackIssue[]);
      for (const raw of issues) {
        const channel = channelOf(raw, settings);
        if (channel && !seen.has(raw.id)) seen.set(raw.id, await toFeedback(raw, channel, base));
      }
    }
    const items = [...seen.values()];
    await setIntakeStatus({ state: "running", sent: 0, found: items.length, error: null });
    const sent = await send(items);
    await setIntakeStatus({ state: "done", sent, found: items.length, error: null });
    return { found: items.length, sent };
  } catch (error) {
    const current = await intakeStatus();
    await setIntakeStatus({ ...current, state: "failed", error: error instanceof Error ? error.message.slice(0, 300) : "Customer feedback could not be imported." });
    throw error;
  }
}

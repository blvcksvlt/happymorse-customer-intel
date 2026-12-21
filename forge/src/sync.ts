import { kvs } from "@forge/kvs";
import { api } from "./backend";
import { getIssue, searchIssues, siteUrl } from "./jira";
import { getIntakeSettings, intakeIssue, isFeedbackRecord } from "./intake";
import type { JiraIssueRecord } from "./types";

// Keeps Happy Morse's copy of the Jira backlog current, so customer feedback is matched to real Jira
// work: a full pass on install and when the PM asks, an hourly pass for changed issues, and issue
// events in between. Jira stays the source of truth.

export type Settings = { projectKeys: string[] };

export async function getSettings(): Promise<Settings> {
  return (await kvs.get<Settings>("settings")) ?? { projectKeys: [] };
}

export async function saveSettings(settings: Settings) {
  const projectKeys = [...new Set(settings.projectKeys.map((key) => key.trim().toUpperCase()).filter((key) => /^[A-Z][A-Z0-9_]{0,49}$/.test(key)))].slice(0, 20);
  await kvs.set("settings", { projectKeys });
  await kvs.delete(pausedKey);
  return { projectKeys };
}

// After an admin clears Happy Morse's data, the backlog stays empty until they choose projects again,
// instead of the hourly pass quietly reading every project.
const pausedKey = "backlog-paused";

export async function resetBacklog() {
  await kvs.set(pausedKey, true);
  await kvs.delete("settings");
}

async function backlogPaused() {
  return Boolean(await kvs.get<boolean>(pausedKey));
}

function scopeJql(settings: Settings) {
  return settings.projectKeys.length ? `project in (${settings.projectKeys.map((key) => `"${key}"`).join(", ")})` : "";
}

function inScope(issue: JiraIssueRecord, settings: Settings) {
  return settings.projectKeys.length === 0 || settings.projectKeys.includes(issue.projectKey.toUpperCase());
}

async function send(all: JiraIssueRecord[], deletedIssueIds: string[] = []) {
  // Customer reports filed in Jira are feedback, not work: they go through intake instead.
  const intake = await getIntakeSettings();
  const issues = all.filter((issue) => !isFeedbackRecord(issue, intake));
  const base = await siteUrl();
  let saved = 0;
  let failed = 0;
  for (let index = 0; index < Math.max(issues.length, 1); index += 100) {
    const batch = issues.slice(index, index + 100);
    if (batch.length === 0 && deletedIssueIds.length === 0) break;
    const result = await api.syncBacklog(base, batch, index === 0 ? deletedIssueIds : []);
    saved += result.saved;
    failed += result.failed.length;
  }
  return { saved, failed };
}

/** Full sync: every issue in scope updated in the last 180 days (at most 500). */
export async function fullSync() {
  const settings = await getSettings();
  const scope = scopeJql(settings);
  const issues = await searchIssues("app", `${scope ? `${scope} AND ` : ""}updated >= -180d ORDER BY updated DESC`, 500);
  const result = await send(issues);
  await kvs.set("last-sync", new Date().toISOString());
  return { found: issues.length, ...result };
}

/** Hourly: only issues changed since the last pass, with five minutes of overlap for clock skew. */
export async function incrementalSync() {
  if (await backlogPaused()) return { found: 0, saved: 0, failed: 0 };
  const last = await kvs.get<string>("last-sync");
  if (!last) return fullSync();
  const since = new Date(new Date(last).getTime() - 5 * 60_000);
  const stamp = `${since.getUTCFullYear()}-${String(since.getUTCMonth() + 1).padStart(2, "0")}-${String(since.getUTCDate()).padStart(2, "0")} ${String(since.getUTCHours()).padStart(2, "0")}:${String(since.getUTCMinutes()).padStart(2, "0")}`;
  const settings = await getSettings();
  const scope = scopeJql(settings);
  // JQL dates are in the site's time zone; a day of overlap is cheap and avoids missing changes.
  const issues = await searchIssues("app", `${scope ? `${scope} AND ` : ""}updated >= "${stamp}" ORDER BY updated DESC`, 500).catch(() =>
    searchIssues("app", `${scope ? `${scope} AND ` : ""}updated >= -1d ORDER BY updated DESC`, 500));
  const result = await send(issues);
  await kvs.set("last-sync", new Date().toISOString());
  return { found: issues.length, ...result };
}

type IssueEvent = { eventType?: string; issue?: { id?: string; key?: string } };

/** Jira issue created, updated or deleted: send just that issue. */
export async function handleIssueEvent(event: IssueEvent) {
  const id = event.issue?.id;
  if (!id) return;
  if (event.eventType === "avi:jira:deleted:issue") {
    await send([], [id]);
    return;
  }
  if (await intakeIssue(id)) return;
  if (await backlogPaused()) return;
  const issue = await getIssue("app", id);
  if (!inScope(issue, await getSettings())) return;
  await send([issue]);
}

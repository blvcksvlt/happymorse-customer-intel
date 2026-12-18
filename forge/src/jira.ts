import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { toRecord, type RawIssue } from "./issue-record";
import type { JiraIssueRecord } from "./types";

export { adfToText } from "./issue-record";
export { markdownToAdf } from "./markdown";

// Jira REST calls. "user" respects the permissions of the person using the app (UI and Rovo); "app"
// is for background work (scheduled sync, install, demo setup).
export type Caller = "user" | "app";

const issueFields = ["summary", "description", "issuetype", "status", "project", "priority", "labels", "created", "updated"];

function requester(as: Caller) {
  return as === "user" ? api.asUser() : api.asApp();
}

export async function jira<T>(as: Caller, path: ReturnType<typeof route>, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await requester(as).requestJira(path, {
    method: init.method ?? "GET",
    headers: { accept: "application/json", ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Jira returned ${response.status}: ${text.slice(0, 300)}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function searchIssues(as: Caller, jql: string, limit = 100): Promise<JiraIssueRecord[]> {
  const issues: JiraIssueRecord[] = [];
  let nextPageToken: string | undefined;
  while (issues.length < limit) {
    const page = await jira<{ issues: RawIssue[]; nextPageToken?: string; isLast?: boolean }>(as, route`/rest/api/3/search/jql`, {
      method: "POST",
      body: { jql, fields: issueFields, maxResults: Math.min(100, limit - issues.length), ...(nextPageToken ? { nextPageToken } : {}) },
    });
    issues.push(...page.issues.map(toRecord));
    if (page.isLast !== false || !page.nextPageToken || page.issues.length === 0) break;
    nextPageToken = page.nextPageToken;
  }
  return issues;
}

export async function getIssue(as: Caller, idOrKey: string): Promise<JiraIssueRecord> {
  return toRecord(await jira<RawIssue>(as, route`/rest/api/3/issue/${idOrKey}?fields=${issueFields.join(",")}`));
}

/** The site's base URL, for links back to issues. Cached, because it never changes for an installation. */
export async function siteUrl(): Promise<string> {
  const cached = await kvs.get<string>("site-url");
  if (cached) return cached;
  const info = await jira<{ baseUrl?: string }>("app", route`/rest/api/3/serverInfo`);
  const url = (info.baseUrl ?? "").replace(/\/+$/, "");
  if (url) await kvs.set("site-url", url);
  return url;
}

export type ProjectSummary = { id: string; key: string; name: string; projectTypeKey: string };

export async function listProjects(as: Caller): Promise<ProjectSummary[]> {
  const page = await jira<{ values: Array<{ id: string; key: string; name: string; projectTypeKey?: string }> }>(as, route`/rest/api/3/project/search?maxResults=100&orderBy=name`);
  return page.values.map(({ id, key, name, projectTypeKey }) => ({ id, key, name, projectTypeKey: projectTypeKey ?? "software" }));
}

const issueTypeCache = new Map<string, Promise<Array<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }>>>();

async function issueTypesFor(as: Caller, projectKey: string) {
  const cacheKey = `${as}:${projectKey}`;
  if (!issueTypeCache.has(cacheKey)) {
    issueTypeCache.set(cacheKey, jira<{ issueTypes?: Array<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }>; values?: Array<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }> }>(
      as, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`,
    ).then((meta) => meta.issueTypes ?? meta.values ?? []).catch((error) => { issueTypeCache.delete(cacheKey); throw error; }));
  }
  return issueTypeCache.get(cacheKey)!;
}

async function issueTypeFor(as: Caller, projectKey: string, preferred: string[]) {
  const types = (await issueTypesFor(as, projectKey)).filter((type) => !type.subtask);
  for (const name of preferred) {
    const match = types.find((type) => type.name.toLowerCase() === name.toLowerCase());
    if (match) return match.id;
  }
  if (!types[0]) throw new Error(`Project ${projectKey} has no issue type Happy Morse can create.`);
  return types[0].id;
}

/** True when the project has an Epic (or another parent level) to group a problem's issues under. */
export async function parentIssueTypeFor(as: Caller, projectKey: string) {
  const types = await issueTypesFor(as, projectKey);
  return types.find((type) => (type.hierarchyLevel ?? 0) >= 1 && !type.subtask) ?? null;
}

import type { AdfDoc } from "./markdown";
export type { AdfDoc } from "./markdown";

export const adf = {
  doc: (...content: unknown[]): AdfDoc => ({ type: "doc", version: 1, content }),
  paragraph: (...parts: Array<string | unknown>) => ({
    type: "paragraph",
    content: parts.map((part) => (typeof part === "string" ? { type: "text", text: part } : part)).filter((part) => !(typeof part === "object" && part && "text" in part && !(part as { text: string }).text)),
  }),
  strong: (text: string) => ({ type: "text", text, marks: [{ type: "strong" }] }),
  link: (text: string, href: string) => ({ type: "text", text, marks: [{ type: "link", attrs: { href } }] }),
  heading: (text: string, level = 3) => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] }),
  bullets: (items: string[]) => ({
    type: "bulletList",
    content: items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: item || "-" }] }] })),
  }),
  quote: (text: string) => ({ type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: text || "-" }] }] }),
};

export async function createIssue(as: Caller, input: { projectKey: string; summary: string; description: AdfDoc; issueTypes: string[]; labels?: string[]; issueTypeId?: string; parentKey?: string; priority?: string }) {
  const issuetype = input.issueTypeId ?? await issueTypeFor(as, input.projectKey, input.issueTypes);
  const created = await jira<{ id: string; key: string }>(as, route`/rest/api/3/issue`, {
    method: "POST",
    body: {
      fields: {
        project: { key: input.projectKey },
        summary: input.summary.slice(0, 250),
        description: input.description,
        issuetype: { id: issuetype },
        ...(input.labels?.length ? { labels: input.labels } : {}),
        ...(input.parentKey ? { parent: { key: input.parentKey } } : {}),
        ...(input.priority ? { priority: { name: input.priority } } : {}),
      },
    },
  }).catch(async (error) => {
    // Some projects hide the priority field from the create screen; try once more without it.
    if (!input.priority || !String(error).includes("priority")) throw error;
    return jira<{ id: string; key: string }>(as, route`/rest/api/3/issue`, { method: "POST", body: { fields: {
      project: { key: input.projectKey }, summary: input.summary.slice(0, 250), description: input.description, issuetype: { id: issuetype },
      ...(input.labels?.length ? { labels: input.labels } : {}), ...(input.parentKey ? { parent: { key: input.parentKey } } : {}),
    } } });
  });
  return getIssue(as, created.id);
}

/**
 * Keeps one Happy Morse comment per issue: finds the earlier comment whose text contains `marker` and
 * edits it, so "Update" doesn't pile up comments. Posts a new one when there is none, or when the
 * earlier one can't be edited (for example, someone else posted it).
 */
export async function upsertComment(as: Caller, issueIdOrKey: string, body: AdfDoc, marker: string) {
  const page = await jira<{ comments?: Array<{ id: string; body?: unknown }> }>(as, route`/rest/api/3/issue/${issueIdOrKey}/comment?orderBy=-created&maxResults=100`).catch(() => null);
  const earlier = page?.comments?.find((comment) => JSON.stringify(comment.body ?? "").includes(marker));
  if (earlier) {
    const updated = await jira<{ id?: string }>(as, route`/rest/api/3/issue/${issueIdOrKey}/comment/${earlier.id}`, { method: "PUT", body: { body } }).catch(() => null);
    if (updated) return { id: updated.id ?? earlier.id, updated: true };
  }
  return { id: await addComment(as, issueIdOrKey, body), updated: false };
}

export async function updateIssueDescription(as: Caller, issueIdOrKey: string, description: AdfDoc) {
  await jira(as, route`/rest/api/3/issue/${issueIdOrKey}`, { method: "PUT", body: { fields: { description } } });
}

export async function addComment(as: Caller, issueIdOrKey: string, body: AdfDoc) {
  const created = await jira<{ id?: string }>(as, route`/rest/api/3/issue/${issueIdOrKey}/comment`, { method: "POST", body: { body } });
  return created?.id ?? null;
}


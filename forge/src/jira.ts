import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { toRecord, type RawIssue } from "./issue-record";
import type { JiraIssueRecord } from "./types";

export { adfToText } from "./issue-record";

// Jira REST calls. "user" respects the permissions of the person using the app (UI and Rovo); "app"
// is for background work (scheduled sync, install, demo setup).
export type Caller = "user" | "app";

const issueFields = ["summary", "description", "issuetype", "status", "project", "priority", "labels", "created", "updated"];

function requester(as: Caller) {
  return as === "user" ? api.asUser() : api.asApp();
}

async function jira<T>(as: Caller, path: ReturnType<typeof route>, init: { method?: string; body?: unknown } = {}): Promise<T> {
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

export async function listProjects(as: Caller): Promise<Array<{ id: string; key: string; name: string }>> {
  const page = await jira<{ values: Array<{ id: string; key: string; name: string }> }>(as, route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  return page.values.map(({ id, key, name }) => ({ id, key, name }));
}

async function issueTypeFor(as: Caller, projectKey: string, preferred: string[]) {
  const meta = await jira<{ issueTypes?: Array<{ id: string; name: string; subtask?: boolean }>; values?: Array<{ id: string; name: string; subtask?: boolean }> }>(
    as, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`,
  );
  const types = (meta.issueTypes ?? meta.values ?? []).filter((type) => !type.subtask);
  for (const name of preferred) {
    const match = types.find((type) => type.name.toLowerCase() === name.toLowerCase());
    if (match) return match.id;
  }
  if (!types[0]) throw new Error(`Project ${projectKey} has no issue type Happy Morse can create.`);
  return types[0].id;
}

export type AdfDoc = { type: "doc"; version: 1; content: unknown[] };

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

export async function createIssue(as: Caller, input: { projectKey: string; summary: string; description: AdfDoc; issueTypes: string[]; labels?: string[] }) {
  const issuetype = await issueTypeFor(as, input.projectKey, input.issueTypes);
  const created = await jira<{ id: string; key: string }>(as, route`/rest/api/3/issue`, {
    method: "POST",
    body: {
      fields: {
        project: { key: input.projectKey },
        summary: input.summary.slice(0, 250),
        description: input.description,
        issuetype: { id: issuetype },
        ...(input.labels?.length ? { labels: input.labels } : {}),
      },
    },
  });
  return getIssue(as, created.id);
}

export async function addComment(as: Caller, issueIdOrKey: string, body: AdfDoc) {
  await jira(as, route`/rest/api/3/issue/${issueIdOrKey}/comment`, { method: "POST", body: { body } });
}

import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import { toRecord, type RawIssue } from "./issue-record";
import type { JiraIssueRecord } from "./types";
import { readScreen, type CreateField, type Screen, type IssueTypeInfo } from "./create-options";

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

export async function updateIssueDescription(as: Caller, issueIdOrKey: string, description: AdfDoc) {
  await jira(as, route`/rest/api/3/issue/${issueIdOrKey}`, { method: "PUT", body: { fields: { description } } });
}

export async function addComment(as: Caller, issueIdOrKey: string, body: AdfDoc) {
  const created = await jira<{ id?: string }>(as, route`/rest/api/3/issue/${issueIdOrKey}/comment`, { method: "POST", body: { body } });
  return created?.id ?? null;
}


// ── Create Jira work: what a project offers, and creating issues with the PM's choices ──

export async function projectIssueTypes(as: Caller, projectKey: string): Promise<IssueTypeInfo[]> {
  return issueTypesFor(as, projectKey);
}

const screenCache = new Map<string, Promise<Screen>>();

/** The fields on a project's create screen for one issue type. */
export async function createScreen(as: Caller, projectKey: string, issueTypeId: string): Promise<Screen> {
  const cacheKey = `${as}:${projectKey}:${issueTypeId}`;
  if (!screenCache.has(cacheKey)) {
    screenCache.set(cacheKey, jira<{ fields?: Array<CreateField & { schema?: { custom?: string } }>; results?: Array<CreateField & { schema?: { custom?: string } }> }>(
      as, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes/${issueTypeId}?maxResults=200`,
    ).then((meta) => readScreen((meta.fields ?? meta.results ?? []).map((field) => ({ ...field, custom: field.schema?.custom ?? field.custom }))))
      .catch((error) => { screenCache.delete(cacheKey); throw error; }));
  }
  return screenCache.get(cacheKey)!;
}

async function openSprints(as: Caller, projectKey: string) {
  const boards = await jira<{ values?: Array<{ id: number; type?: string }> }>(as, route`/rest/agile/1.0/board?projectKeyOrId=${projectKey}&maxResults=10`);
  const sprints = new Map<number, { id: number; name: string; state: string }>();
  for (const board of (boards.values ?? []).filter((item) => item.type !== "kanban")) {
    const page = await jira<{ values?: Array<{ id: number; name: string; state: string }> }>(as, route`/rest/agile/1.0/board/${String(board.id)}/sprint?state=active,future&maxResults=50`).catch(() => ({ values: [] }));
    for (const sprint of page.values ?? []) sprints.set(sprint.id, { id: sprint.id, name: sprint.name, state: sprint.state });
  }
  return [...sprints.values()].sort((left, right) => (left.state === "active" ? 0 : 1) - (right.state === "active" ? 0 : 1));
}

export type CreateOptions = {
  types: Array<{ id: string; name: string; level: number }>;
  fields: Record<string, string[]>;
  epics: Array<{ key: string; title: string }>;
  priorities: string[];
  sprints: Array<{ id: number; name: string; state: string }>;
  components: Array<{ id: string; name: string }>;
  labels: string[];
  subtasks: boolean;
};

/** Everything the Create Jira work dialog can offer for a project. Anything Jira won't give is left empty, and the dialog hides it. */
export async function createOptions(as: Caller, projectKey: string): Promise<CreateOptions> {
  const all = await issueTypesFor(as, projectKey);
  const types = all.filter((type) => !type.subtask && (type.hierarchyLevel ?? 0) <= 1);
  const screens = await Promise.all(types.map(async (type) => [type.id, await createScreen(as, projectKey, type.id).catch(() => null)] as const));
  const fields: Record<string, string[]> = {};
  for (const [id, screen] of screens) if (screen) fields[id] = [...screen.ids, ...(screen.sprintFieldId ? ["sprint"] : [])];
  const first = screens.map(([, screen]) => screen).filter((screen): screen is Screen => Boolean(screen));
  const epicTypes = types.filter((type) => (type.hierarchyLevel ?? 0) >= 1).map((type) => type.id);
  const [epics, sprints, labels] = await Promise.all([
    epicTypes.length
      ? searchIssues(as, `project = "${projectKey}" AND issuetype in (${epicTypes.join(",")}) AND statusCategory != Done ORDER BY updated DESC`, 100).catch(() => [])
      : Promise.resolve([]),
    first.some((screen) => screen.sprintFieldId) ? openSprints(as, projectKey).catch(() => []) : Promise.resolve([]),
    jira<{ values?: string[] }>(as, route`/rest/api/3/label?maxResults=1000`).then((page) => page.values ?? []).catch(() => []),
  ]);
  const priorities = first.find((screen) => screen.priorities.length)?.priorities.map((value) => value.name) ?? [];
  const components = first.find((screen) => screen.components.length)?.components ?? [];
  return {
    types: types.map((type) => ({ id: type.id, name: type.name, level: type.hierarchyLevel ?? 0 })),
    fields,
    epics: epics.map((issue) => ({ key: issue.key, title: issue.summary })),
    priorities,
    sprints,
    components,
    labels: labels.filter((label) => label !== "happy-morse"),
    subtasks: all.some((type) => type.subtask),
  };
}

/** Creates one issue of a given type with the optional fields already chosen for it. */
export async function createIssueOfType(as: Caller, input: { projectKey: string; issueTypeId: string; summary: string; description: AdfDoc; fields: Record<string, unknown> }) {
  const base = { project: { key: input.projectKey }, summary: input.summary.slice(0, 250), description: input.description, issuetype: { id: input.issueTypeId } };
  const created = await jira<{ id: string; key: string }>(as, route`/rest/api/3/issue`, { method: "POST", body: { fields: { ...base, ...input.fields } } })
    .catch((error) => {
      // If Jira refuses one of the extra fields, create the issue anyway with its place in the hierarchy and labels.
      if (!String(error).includes("400")) throw error;
      const { parent, labels } = input.fields;
      return jira<{ id: string; key: string }>(as, route`/rest/api/3/issue`, { method: "POST", body: { fields: { ...base, ...(parent ? { parent } : {}), ...(labels ? { labels } : {}) } } });
    });
  return getIssue(as, created.id);
}

/** Attaches a file to an issue, the way a person drops one onto it in Jira. */
export async function addAttachment(as: Caller, issueKey: string, file: { fileName: string; contentType: string; bytes: Uint8Array }) {
  const form = new FormData();
  form.append("file", new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.contentType }), file.fileName);
  const response = await requester(as).requestJira(route`/rest/api/3/issue/${issueKey}/attachments`, {
    method: "POST",
    headers: { accept: "application/json", "X-Atlassian-Token": "no-check" },
    body: form as never,
  });
  if (!response.ok) throw new Error(`Jira returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
}

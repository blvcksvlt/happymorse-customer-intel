import type { JiraIssueRecord } from "./types";

/** Flattens Atlassian Document Format to plain text, which is all the matching pipeline needs. */
export function adfToText(node: unknown): string {
  if (!node || typeof node !== "object") return typeof node === "string" ? node : "";
  const value = node as { type?: string; text?: string; content?: unknown[] };
  if (value.type === "text") return value.text ?? "";
  const children = (value.content ?? []).map(adfToText).join(value.type === "doc" || value.type === "bulletList" || value.type === "orderedList" ? "\n" : "");
  return ["paragraph", "heading", "listItem", "blockquote", "codeBlock"].includes(value.type ?? "") ? `${children}\n` : children;
}

export type RawIssue = {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    project?: { key?: string; name?: string };
    priority?: { name?: string } | null;
    labels?: string[];
    created?: string;
    updated?: string;
  };
};

export function toRecord(issue: RawIssue): JiraIssueRecord {
  const fields = issue.fields ?? {};
  return {
    id: issue.id,
    key: issue.key,
    summary: (fields.summary || issue.key).slice(0, 300),
    description: adfToText(fields.description).replace(/\n{3,}/g, "\n\n").trim().slice(0, 20_000),
    issueType: fields.issuetype?.name ?? "Task",
    status: fields.status?.name ?? "To Do",
    statusCategory: fields.status?.statusCategory?.key ?? "new",
    projectKey: fields.project?.key ?? "",
    projectName: fields.project?.name ?? "",
    priority: fields.priority?.name ?? null,
    labels: (fields.labels ?? []).slice(0, 50),
    created: fields.created ?? "",
    updated: fields.updated ?? "",
  };
}


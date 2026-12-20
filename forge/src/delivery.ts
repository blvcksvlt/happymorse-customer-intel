import { kvs } from "@forge/kvs";
import { siteUrl, createIssue, markdownToAdf, parentIssueTypeFor, adf, addComment, updateIssueDescription, type Caller } from "./jira";
import { workspace, type ActingUser } from "./backend";
import type { DeliveryPlan, DeliveryPriority } from "./shared/contracts";
import type { JiraIssueRecord } from "./types";

// Sends an approved customer problem to Jira, the way the web app sends it to a tracker: one parent
// issue (an Epic where the project has one) with a child issue per ticket in the reviewed plan, each
// carrying the customer evidence. Happy Morse then links the parent to the problem.

const priorityName: Record<DeliveryPriority, string> = { urgent: "Highest", high: "High", medium: "Medium", low: "Low" };

export type ReviewedPlan = Pick<DeliveryPlan, "priority" | "parent" | "children">;

// Which Jira issue a document was sent to, and which version of the document it carries, so the
// document page can show "Open in Jira" or, after an edit, "Update on Jira".
export type ArtifactInJira = { parentKey: string; url: string | null; children: string[]; version: number; updatedAt: string };
const artifactKey = (artifactId: string) => `artifact-jira:${artifactId}`;

export async function artifactInJira(artifactId: string) {
  return (await kvs.get<ArtifactInJira>(artifactKey(artifactId))) ?? null;
}

/** Puts the latest version of a sent document on its Jira parent issue and notes the change there. */
export async function updateArtifactInJira(as: Caller, input: { artifactId: string; version: number; title: string; content: string }) {
  const record = await artifactInJira(input.artifactId);
  if (!record) throw new Error("This document hasn’t been sent to Jira yet.");
  await updateIssueDescription(as, record.parentKey, markdownToAdf(input.content.slice(0, 30_000)));
  await addComment(as, record.parentKey, markdownToAdf(`Updated from Happy Morse: **${input.title}**, version ${input.version}. The description now holds the latest version.`));
  const updated: ArtifactInJira = { ...record, version: input.version, updatedAt: new Date().toISOString() };
  await kvs.set(artifactKey(input.artifactId), updated);
  return updated;
}

/** Adds a document Happy Morse wrote to an existing Jira issue, as a comment that holds the whole document. */
export async function attachArtifactToIssue(as: Caller, input: { issueKey: string; title: string; version: number; content: string }) {
  const intro = `From Happy Morse: **${input.title}**, version ${input.version}.\n\n`;
  await addComment(as, input.issueKey, markdownToAdf(intro + input.content.slice(0, 30_000)));
}

export async function publishPlanToJira(as: Caller, user: ActingUser, input: { entityType: "opportunity" | "artifact"; entityId: string; projectKey: string; plan: ReviewedPlan; version?: number }) {
  const parentType = await parentIssueTypeFor(as, input.projectKey);
  const priority = priorityName[input.plan.priority];
  const parent = await createIssue(as, {
    projectKey: input.projectKey,
    summary: input.plan.parent.title,
    description: markdownToAdf(input.plan.parent.description),
    issueTypes: ["Epic", "Story", "Task"],
    ...(parentType ? { issueTypeId: parentType.id } : {}),
    labels: ["happy-morse"],
    priority,
  });
  const children: JiraIssueRecord[] = [];
  const failed: string[] = [];
  for (const ticket of input.plan.children) {
    const description = markdownToAdf(ticket.description);
    if (ticket.acceptanceCriteria.length) description.content.push(adf.heading("Acceptance criteria", 3), adf.bullets(ticket.acceptanceCriteria));
    try {
      children.push(await createIssue(as, {
        projectKey: input.projectKey,
        summary: ticket.title,
        description,
        issueTypes: ticket.kind === "bug" ? ["Bug", "Task"] : ticket.kind === "task" ? ["Task", "Story"] : ["Story", "Task"],
        labels: ["happy-morse"],
        // Under an Epic in projects that have one; otherwise the issues stand alone, linked by label.
        ...(parentType ? { parentKey: parent.key } : {}),
        priority,
      }));
    } catch {
      failed.push(ticket.title);
    }
  }
  const base = await siteUrl();
  await workspace.deliveryPublished({ siteUrl: base, entityType: input.entityType, entityId: input.entityId, parent, children }, user);
  if (input.entityType === "artifact") {
    await kvs.set(artifactKey(input.entityId), {
      parentKey: parent.key, url: base ? `${base}/browse/${parent.key}` : null, children: children.map((issue) => issue.key),
      version: input.version ?? 1, updatedAt: new Date().toISOString(),
    } satisfies ArtifactInJira);
  }
  return {
    parent: { key: parent.key, url: base ? `${base}/browse/${parent.key}` : null },
    children: children.map((issue) => ({ key: issue.key, title: issue.summary, url: base ? `${base}/browse/${issue.key}` : null })),
    failed,
  };
}

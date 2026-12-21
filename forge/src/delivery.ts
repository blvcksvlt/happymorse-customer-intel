import { kvs } from "@forge/kvs";
import { siteUrl, createIssueOfType, createScreen, projectIssueTypes, markdownToAdf, adf, addComment, updateIssueDescription, type Caller } from "./jira";
import { layout, optionalFields, type CreateChoices } from "./create-options";
import { workspace, type ActingUser } from "./backend";
import type { DeliveryPlan, DeliveryPriority } from "./shared/contracts";
import type { JiraIssueRecord } from "./types";

// Sends an approved customer problem to Jira, the way the web app sends it to a tracker: one top
// issue (an Epic by default, or the type the PM picks) with an issue per ticket in the reviewed plan,
// each carrying the customer evidence and the PM's choices of priority, assignee, sprint, components
// and labels. Happy Morse then links the top issue to the problem.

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

export async function publishPlanToJira(as: Caller, user: ActingUser, input: { entityType: "opportunity" | "artifact"; entityId: string; projectKey: string; plan: ReviewedPlan; choices?: CreateChoices; attach?: { id: string; version: number }; version?: number }) {
  const types = await projectIssueTypes(as, input.projectKey);
  const standard = types.filter((type) => !type.subtask && (type.hierarchyLevel ?? 0) === 0);
  const byName = (names: string[]) => names.map((name) => standard.find((type) => type.name.toLowerCase() === name.toLowerCase())).find(Boolean) ?? standard[0];
  const chosen = input.choices ?? {};
  const top = types.find((type) => type.id === chosen.topTypeId && !type.subtask)
    ?? types.find((type) => (type.hierarchyLevel ?? 0) === 1 && !type.subtask) ?? byName(["Story", "Task"]);
  if (!top) throw new Error(`Project ${input.projectKey} has no issue type Happy Morse can create.`);
  const shape = layout(types, top.id);
  const choices: CreateChoices = { ...chosen, priority: chosen.priority || priorityName[input.plan.priority] };

  // The document version the plan came from goes into the top issue's description as formatted text,
  // after the summary and customer evidence. Jira descriptions hold about 32,000 characters.
  let added: string | null = null;
  let addError: string | null = null;
  let description = input.plan.parent.description;
  if (input.attach) {
    try {
      const text = await workspace.artifactText(input.attach.id, input.attach.version, user);
      const room = Math.max(0, 30_000 - description.length - 200);
      const body = text.markdown.length > room ? `${text.markdown.slice(0, room)}\n\n_The rest of this document is in Happy Morse._` : text.markdown;
      description = `${description}\n\n---\n\n# ${text.title} (version ${text.version})\n\n${body}`;
      added = `${text.type} version ${text.version}`;
    } catch (error) {
      addError = error instanceof Error ? error.message : "The document couldn’t be added.";
    }
  }

  const parent = await createIssueOfType(as, {
    projectKey: input.projectKey,
    issueTypeId: top.id,
    summary: input.plan.parent.title,
    description: markdownToAdf(description),
    fields: optionalFields(await createScreen(as, input.projectKey, top.id), choices, {
      ...(!shape.topIsParent && chosen.parentKey ? { parent: chosen.parentKey } : {}),
      sprint: shape.topInSprint,
    }),
  });
  const children: JiraIssueRecord[] = [];
  const failed: string[] = [];
  for (const ticket of input.plan.children) {
    const description = markdownToAdf(ticket.description);
    if (ticket.acceptanceCriteria.length) description.content.push(adf.heading("Acceptance criteria", 3), adf.bullets(ticket.acceptanceCriteria));
    const typeId = shape.childrenAs === "subtasks" ? shape.subtaskTypeId! : byName(ticket.kind === "bug" ? ["Bug", "Task"] : ticket.kind === "task" ? ["Task", "Story"] : ["Story", "Task"])?.id;
    try {
      if (!typeId) throw new Error("No issue type for this ticket.");
      // Under the epic, as sub-tasks of the story or task, or beside it (under the same epic) when the project has no sub-tasks.
      const parentKey = shape.childrenAs === "standalone" ? chosen.parentKey : parent.key;
      children.push(await createIssueOfType(as, {
        projectKey: input.projectKey,
        issueTypeId: typeId,
        summary: ticket.title,
        description,
        fields: optionalFields(await createScreen(as, input.projectKey, typeId), choices, {
          ...(parentKey ? { parent: parentKey } : {}),
          sprint: shape.childrenAs !== "subtasks",
        }),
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
      version: input.attach?.id === input.entityId ? input.attach.version : input.version ?? 1, updatedAt: new Date().toISOString(),
    } satisfies ArtifactInJira);
  }
  return {
    parent: { key: parent.key, url: base ? `${base}/browse/${parent.key}` : null },
    children: children.map((issue) => ({ key: issue.key, title: issue.summary, url: base ? `${base}/browse/${issue.key}` : null })),
    failed,
    document: added,
    documentError: addError,
  };
}

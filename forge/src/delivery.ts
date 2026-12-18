import { siteUrl, createIssue, markdownToAdf, parentIssueTypeFor, adf, type Caller } from "./jira";
import { workspace, type ActingUser } from "./backend";
import type { DeliveryPlan, DeliveryPriority } from "./shared/contracts";
import type { JiraIssueRecord } from "./types";

// Sends an approved customer problem to Jira, the way the web app sends it to a tracker: one parent
// issue (an Epic where the project has one) with a child issue per ticket in the reviewed plan, each
// carrying the customer evidence. Happy Morse then links the parent to the problem.

const priorityName: Record<DeliveryPriority, string> = { urgent: "Highest", high: "High", medium: "Medium", low: "Low" };

export type ReviewedPlan = Pick<DeliveryPlan, "priority" | "parent" | "children">;

export async function publishPlanToJira(as: Caller, user: ActingUser, input: { entityType: "opportunity" | "artifact"; entityId: string; projectKey: string; plan: ReviewedPlan }) {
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
  return {
    parent: { key: parent.key, url: base ? `${base}/browse/${parent.key}` : null },
    children: children.map((issue) => ({ key: issue.key, title: issue.summary, url: base ? `${base}/browse/${issue.key}` : null })),
    failed,
  };
}

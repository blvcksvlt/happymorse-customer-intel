import type { ArtifactType, ArtifactView, DecisionView, OpportunityView, ProductContextItemView } from "../../shared/contracts";

// What the problem page's tabs show: its Jira work, and everything done on it, newest first.
// Pure, so it can be tested without Forge.

export type JiraRow = {
  key: string;
  title: string;
  status: string | null;
  url: string | null;
  progress: string | null;
  plan: string | null;
};

/** The problem's Jira work, once per issue: the work it's linked to and the work sent from it are often the same issue. */
export function jiraRows(opportunity: OpportunityView): JiraRow[] {
  const rows: JiraRow[] = [];
  const work = opportunity.linkedWork;
  if (work && (work.identifier || work.title)) {
    rows.push({ key: work.identifier ?? "", title: work.title, status: work.status || null, url: work.url, progress: null, plan: work.planningSummary });
  }
  for (const delivery of opportunity.delivery ?? []) {
    if (delivery.provider !== "jira" || !delivery.parent) continue;
    const progress = delivery.tickets.total > 0 ? `${delivery.tickets.done} of ${delivery.tickets.total} done` : null;
    const same = rows.find((row) => row.key && row.key === delivery.parent!.key);
    if (same) {
      same.progress = progress;
      same.url = same.url ?? delivery.parent.url;
      same.status = same.status ?? delivery.parent.stateName;
      continue;
    }
    rows.push({ key: delivery.parent.key ?? "", title: delivery.parent.title, status: delivery.parent.stateName, url: delivery.parent.url, progress, plan: null });
  }
  return rows;
}

export type ActivityItem = { at: string; what: string; detail: string | null };

const decisionWords: Record<string, string> = { accepted: "Committed", deferred: "Not now", rejected: "Declined" };

/** Everything done on a problem, newest first: decisions, documents, Jira work, and when customers reported it. */
export function problemActivity(
  opportunity: OpportunityView,
  decisions: DecisionView[],
  documents: ArtifactView[],
  documentName: (type: ArtifactType) => string,
): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const decision of decisions) {
    if (decision.opportunityId !== opportunity.id) continue;
    items.push({ at: decision.createdAt, what: `${decisionWords[decision.decision] ?? decision.decision} by ${decision.decisionMakerName}`, detail: decision.rationale || null });
  }
  for (const document of documents) {
    if (document.opportunityId !== opportunity.id) continue;
    const name = documentName(document.type);
    items.push({ at: document.updatedAt, what: document.currentVersion > 1 ? `${name} updated to version ${document.currentVersion}` : `${name} written`, detail: null });
  }
  for (const row of opportunity.delivery ?? []) {
    if (row.provider !== "jira" || !row.parent) continue;
    const key = row.parent.key ?? row.parent.title;
    items.push({ at: row.updatedAt, what: `${key} in Jira: ${row.tickets.done} of ${row.tickets.total} done`, detail: row.parent.stateName });
  }
  items.push({ at: opportunity.firstSeenAt, what: "First customer report", detail: null });
  if (opportunity.lastSeenAt && opportunity.lastSeenAt !== opportunity.firstSeenAt) items.push({ at: opportunity.lastSeenAt, what: "Latest customer report", detail: null });
  return items.sort((left, right) => right.at.localeCompare(left.at));
}

type WorkItem = Pick<ProductContextItemView, "title" | "status" | "url" | "externalId" | "planningSummary" | "sourceUpdatedAt" | "demand">;

/** A Jira work item as a row of the Jira work tab. */
export function workRow(item: WorkItem): JiraRow {
  return { key: item.demand.identifier ?? item.externalId ?? "", title: item.title, status: item.status || null, url: item.url, progress: null, plan: item.planningSummary };
}

/** What happened around a Jira work item, newest first: customer reports, demand shared with the team, and its last change in Jira. */
export function workActivity(item: WorkItem, reports: Array<{ occurredAt: string }>): ActivityItem[] {
  const items: ActivityItem[] = [];
  const key = item.demand.identifier ?? item.externalId ?? item.title;
  const dates = reports.map((report) => report.occurredAt).sort();
  if (dates[0]) items.push({ at: dates[0], what: "First customer report", detail: null });
  if (dates.length > 1 && dates[dates.length - 1] !== dates[0]) items.push({ at: dates[dates.length - 1]!, what: "Latest customer report", detail: null });
  if (item.demand.pushedAt) items.push({ at: item.demand.pushedAt, what: `Customer demand shared on ${key}`, detail: item.demand.pushedFeedbackCount ? `${item.demand.pushedFeedbackCount} reports` : null });
  if (item.sourceUpdatedAt) items.push({ at: item.sourceUpdatedAt, what: `${key} updated in Jira`, detail: item.status || null });
  return items.sort((left, right) => right.at.localeCompare(left.at));
}

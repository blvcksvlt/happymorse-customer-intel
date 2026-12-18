import type { OpportunityView, ProductContextItemView, WorkspaceSnapshot } from "../../shared/contracts";

// The Home analytics, computed the way the web app computes them, as rows for Atlassian charts.

const dayMs = 86_400_000;

export type RangeKey = "7d" | "28d" | "90d" | "year" | "all";
export type DateRange = { key: RangeKey; label: string; start: number | null; end: number | null };

export const rangeOptions: Array<{ value: RangeKey; label: string }> = [
  { value: "7d", label: "Last 7 days" },
  { value: "28d", label: "Last 28 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "year", label: "This year" },
  { value: "all", label: "All time" },
];

export function dateRange(key: RangeKey, now = new Date()): DateRange {
  const label = rangeOptions.find((item) => item.value === key)!.label;
  if (key === "all") return { key, label, start: null, end: null };
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const start = new Date(now);
  if (key === "year") start.setMonth(0, 1);
  else start.setDate(start.getDate() - (key === "7d" ? 7 : key === "28d" ? 28 : 90) + 1);
  start.setHours(0, 0, 0, 0);
  return { key, label, start: start.getTime(), end: end.getTime() };
}

function within(value: string | null | undefined, range: DateRange) {
  if (!value) return false;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return false;
  return (range.start === null || time >= range.start) && (range.end === null || time <= range.end);
}

/** The workspace limited to evidence and decisions from the period (work stages stay current). */
export function snapshotForRange(snapshot: WorkspaceSnapshot, range: DateRange): WorkspaceSnapshot {
  if (range.start === null && range.end === null) return snapshot;
  const feedback = snapshot.feedback.filter((item) => within(item.occurredAt, range));
  const opportunities = snapshot.opportunities.flatMap((item) => {
    const supportingFeedback = item.supportingFeedback.filter((evidence) => within(evidence.occurredAt, range));
    if (supportingFeedback.length === 0) return [];
    const affectedAccounts = [...new Set(supportingFeedback.map((evidence) => evidence.company).filter(Boolean))];
    const totalArr = [...new Map(supportingFeedback.filter((evidence) => evidence.arr !== null).map((evidence) => [evidence.company, evidence.arr ?? 0])).values()].reduce((sum, value) => sum + value, 0);
    const share = supportingFeedback.length / Math.max(1, item.supportingFeedback.length);
    return [{ ...item, supportingFeedback, feedbackCount: supportingFeedback.length, affectedAccounts, totalArr, impactScore: item.impactScore * share }];
  });
  const byWork = new Map<string, typeof feedback>();
  feedback.forEach((item) => item.matchedContext.forEach((context) => byWork.set(context.id, [...(byWork.get(context.id) ?? []), item])));
  const productContext = snapshot.productContext.map((item) => {
    const matches = byWork.get(item.id) ?? [];
    const accounts = [...new Map(matches.map((match) => [match.company, match.account?.arr ?? 0])).entries()];
    return { ...item, feedbackCount: matches.length, affectedAccounts: accounts.map(([company]) => company), demand: { ...item.demand, accountCount: accounts.length, totalArr: accounts.reduce((sum, [, arr]) => sum + arr, 0), lastEvidenceAt: matches.map((match) => match.occurredAt).sort().at(-1) ?? null, newDemandSinceCompletion: item.demand.completed ? matches.length : 0 } };
  });
  return {
    ...snapshot,
    feedback,
    opportunities,
    inbox: opportunities.filter((item) => item.inboxState),
    decisionCards: snapshot.decisionCards.filter((item) => within(item.occurredAt, range)),
    matchReviews: snapshot.matchReviews.filter((item) => within(item.createdAt, range)),
    decisions: snapshot.decisions.filter((item) => within(item.createdAt, range)),
    productContext,
  };
}

/** Distinct companies per interval for the four most-reported problems. */
export function problemTrendRows(opportunities: OpportunityView[], range: DateRange) {
  const problems = opportunities.filter((item) => item.supportingFeedback.length > 0).sort((a, b) => b.feedbackCount - a.feedbackCount).slice(0, 4);
  if (problems.length === 0) return { rows: [] as Array<{ period: string; problem: string; companies: number }>, problems };
  const times = problems.flatMap((problem) => problem.supportingFeedback.map((item) => new Date(item.occurredAt).getTime())).filter(Number.isFinite);
  const domainStart = range.start ?? Math.min(...times);
  const domainEnd = range.end ?? Math.max(...times);
  const span = Math.max(dayMs, domainEnd - domainStart + 1);
  const count = Math.min(8, Math.max(2, Math.ceil(span / dayMs)));
  const size = span / count;
  const label = (time: number) => new Date(time).toLocaleDateString("en-US", span > 366 * dayMs ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" });
  const rows: Array<{ period: string; problem: string; companies: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const start = domainStart + index * size;
    const end = index === count - 1 ? domainEnd + 1 : domainStart + (index + 1) * size;
    for (const problem of problems) {
      const companies = new Set(problem.supportingFeedback.filter((item) => {
        const time = new Date(item.occurredAt).getTime();
        return time >= start && time < end;
      }).map((item) => item.company)).size;
      rows.push({ period: label(start), problem: shortTitle(problem.title), companies });
    }
  }
  return { rows, problems };
}

export function shortTitle(title: string, length = 40) {
  return title.length > length ? `${title.slice(0, length - 1)}…` : title;
}

export function impactRows(opportunities: OpportunityView[]) {
  return [...opportunities].sort((a, b) => b.impactScore - a.impactScore).slice(0, 6)
    .map((item) => ({ problem: shortTitle(item.title), impact: Math.round(item.impactScore), companies: item.affectedAccounts.length, id: item.id }));
}

export function workStage(item: ProductContextItemView) {
  if (item.demand.completed || /done|complete|shipped|released|closed/i.test(item.status)) return "Shipped";
  if (/progress|started|doing|development|active|review/i.test(item.status)) return "In progress";
  if (/planned|roadmap|scheduled|cycle|quarter|selected|q[1-4]/i.test(item.status)) return "Planned";
  return "Backlog";
}

/** Company–work relationships by where the work stands; problems with no linked work count as uncovered. */
export function coverageRows(snapshot: WorkspaceSnapshot) {
  const buckets = new Map<string, number>([["No linked work", 0], ["Backlog", 0], ["Planned", 0], ["In progress", 0], ["Shipped", 0]]);
  buckets.set("No linked work", snapshot.opportunities.filter((item) => !item.linkedWork).reduce((sum, item) => sum + (item.affectedAccounts.length || 1), 0));
  snapshot.productContext.forEach((item) => {
    if (item.demand.accountCount <= 0) return;
    const stage = workStage(item);
    buckets.set(stage, (buckets.get(stage) ?? 0) + item.demand.accountCount);
  });
  return [...buckets.entries()].map(([stage, value]) => ({ stage, value }));
}

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function decisionFlow(snapshot: WorkspaceSnapshot, now = Date.now()) {
  const rows = [
    { outcome: "Committed", value: snapshot.decisions.filter((item) => item.decision === "accepted").length },
    { outcome: "Not now", value: snapshot.decisions.filter((item) => item.decision === "deferred").length },
    { outcome: "Declined", value: snapshot.decisions.filter((item) => item.decision === "rejected").length },
  ];
  const byId = new Map(snapshot.opportunities.map((item) => [item.id, item]));
  const cycle = snapshot.decisions.flatMap((item) => {
    const opportunity = byId.get(item.opportunityId);
    return opportunity ? [Math.max(0, (new Date(item.createdAt).getTime() - new Date(opportunity.firstSeenAt).getTime()) / dayMs)] : [];
  });
  const oldestOpen = snapshot.opportunities.filter((item) => !item.latestDecision).reduce<number | null>((oldest, item) => {
    const age = Math.max(0, (now - new Date(item.firstSeenAt).getTime()) / dayMs);
    return oldest === null || age > oldest ? age : oldest;
  }, null);
  return { rows, medianDays: median(cycle), oldestOpen, needsReview: snapshot.decisions.filter((item) => item.needsReview).length };
}

export function postShipRows(items: ProductContextItemView[]) {
  return items.filter((item) => item.demand.completed && item.feedbackCount > 0).sort((a, b) => b.feedbackCount - a.feedbackCount).slice(0, 5)
    .map((item) => ({ work: shortTitle(`${item.demand.identifier ? `${item.demand.identifier} ` : ""}${item.title}`), reports: item.feedbackCount, id: item.id }));
}

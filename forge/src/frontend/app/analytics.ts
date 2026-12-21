import type { DecisionView, FeedbackView, OpportunityView, ProductContextItemView, WorkspaceSnapshot } from "../../shared/contracts";

// Home's numbers, tables and chart rows. One date range drives all of them, and changes are compared
// with the period of the same length just before it. Pure functions, so they are unit-tested without Jira.

const dayMs = 86_400_000;

export type RangeKey = "3d" | "thisWeek" | "lastWeek" | "30d" | "thisMonth" | "lastMonth" | "90d" | "custom";
export const rangeOptions: Array<{ value: RangeKey; label: string }> = [
  { value: "3d", label: "Last 3 days" },
  { value: "thisWeek", label: "This week" },
  { value: "lastWeek", label: "Last week" },
  { value: "30d", label: "Last 30 days" },
  { value: "thisMonth", label: "This month" },
  { value: "lastMonth", label: "Last month" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom range" },
];

/** A span of whole local days, and how to name it in a sentence ("in the last 3 days"). */
export type DateRange = { start: number; end: number; label: string };

const startOfDay = (time: number) => { const day = new Date(time); day.setHours(0, 0, 0, 0); return day.getTime(); };
const endOfDay = (time: number) => { const day = new Date(time); day.setHours(23, 59, 59, 999); return day.getTime(); };
const addDays = (time: number, days: number) => { const day = new Date(time); day.setDate(day.getDate() + days); return day.getTime(); };
const shortDate = (time: number) => new Date(time).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "2026-12-01" as local midnight, or null. */
export function parseDay(value: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(day.getTime()) ? day.getTime() : null;
}

/** Local "YYYY-MM-DD", the date picker's format. */
export function dayValue(time: number) {
  const day = new Date(time);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

/** The range for a choice. Weeks start on Monday; a custom range needs both days, in order, and not in the future. */
export function rangeFor(key: RangeKey, now = new Date(), custom?: { from?: string | null; to?: string | null }): DateRange | null {
  const today = startOfDay(now.getTime());
  const monday = addDays(today, -((new Date(today).getDay() + 6) % 7));
  if (key === "3d") return { start: addDays(today, -2), end: endOfDay(today), label: "the last 3 days" };
  if (key === "thisWeek") return { start: monday, end: endOfDay(today), label: "this week" };
  if (key === "lastWeek") return { start: addDays(monday, -7), end: monday - 1, label: "last week" };
  if (key === "30d") return { start: addDays(today, -29), end: endOfDay(today), label: "the last 30 days" };
  if (key === "90d") return { start: addDays(today, -89), end: endOfDay(today), label: "the last 90 days" };
  const firstOfMonth = new Date(new Date(today).getFullYear(), new Date(today).getMonth(), 1).getTime();
  if (key === "thisMonth") return { start: firstOfMonth, end: endOfDay(today), label: "this month" };
  if (key === "lastMonth") {
    const first = new Date(new Date(firstOfMonth).getFullYear(), new Date(firstOfMonth).getMonth() - 1, 1).getTime();
    return { start: first, end: firstOfMonth - 1, label: "last month" };
  }
  const from = parseDay(custom?.from);
  const to = parseDay(custom?.to);
  if (from === null || to === null || from > to || from > today) return null;
  const end = endOfDay(Math.min(to, today));
  return { start: from, end, label: `${shortDate(from)} to ${shortDate(end)}` };
}

/** The period of the same length just before the range. */
export function previousRange(range: DateRange): DateRange {
  const length = range.end - range.start + 1;
  return { start: range.start - length, end: range.start - 1, label: "the period before" };
}

const timeOf = (value: string | null | undefined) => {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(time) ? time : null;
};
const inside = (value: string | null | undefined, span: { start: number; end: number }) => {
  const time = timeOf(value);
  return time !== null && time >= span.start && time <= span.end;
};
const companyKey = (company: string) => company.trim().toLowerCase();

type Report = { id: string; company: string; occurredAt: string };

/** Every customer report once: the feedback list, or the problems' reports when the list is empty. */
export function allReports(snapshot: Pick<WorkspaceSnapshot, "feedback" | "opportunities">): Report[] {
  if (snapshot.feedback.length) return snapshot.feedback.map((item: FeedbackView) => ({ id: item.id, company: item.company, occurredAt: item.occurredAt }));
  const seen = new Map<string, Report>();
  snapshot.opportunities.forEach((item) => item.supportingFeedback.forEach((report) => seen.set(report.id, { id: report.id, company: report.company, occurredAt: report.occurredAt })));
  return [...seen.values()];
}

function percentChange(now: number, before: number) {
  if (before === 0) return now === 0 ? 0 : null;
  return Math.round(((now - before) / before) * 100);
}

/** How many of the dates fall in the range and in the period before it. */
export function compareRange(values: string[], range: DateRange) {
  const before = previousRange(range);
  const recent = values.filter((value) => inside(value, range)).length;
  const previous = values.filter((value) => inside(value, before)).length;
  return { recent, previous, change: percentChange(recent, previous) };
}

/** Distinct companies reporting in the range and in the period before it. */
export function compareCompanies(reports: Report[], range: DateRange) {
  const count = (span: { start: number; end: number }) => new Set(reports.filter((item) => inside(item.occurredAt, span)).map((item) => companyKey(item.company)).filter(Boolean)).size;
  const recent = count(range);
  const previous = count(previousRange(range));
  return { recent, previous, change: percentChange(recent, previous) };
}

export function changeText(change: number | null, previous: number) {
  if (change === null) return "New: none in the period before";
  if (change === 0) return previous === 0 ? "None in the period before either" : "Same as the period before";
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}% on the period before`;
}


const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** The feedback reported in a span of time. */
export function reportsIn(feedback: FeedbackView[], span: { start: number; end: number }) {
  return feedback.filter((item) => inside(item.occurredAt, span));
}

/** ARR of the distinct companies that reported something, in the range and the period before. Null when no account has ARR. */
export function revenueReporting(feedback: FeedbackView[], range: DateRange) {
  if (!feedback.some((item) => item.account?.arr)) return null;
  const total = (span: { start: number; end: number }) => {
    const byCompany = new Map<string, number>();
    for (const item of reportsIn(feedback, span)) {
      const key = item.account?.id ?? companyKey(item.company);
      byCompany.set(key, Math.max(byCompany.get(key) ?? 0, item.account?.arr ?? 0));
    }
    return [...byCompany.values()].reduce((sum, value) => sum + value, 0);
  };
  const recent = total(range);
  const previous = total(previousRange(range));
  const currency = feedback.find((item) => item.account?.currency)?.account?.currency ?? null;
  return { recent, previous, change: percentChange(recent, previous), currency };
}

// Where a problem stands in Jira. "Not planned" is demand nobody has decided about or planned work for.
export type PlanState = "not_planned" | "not_now" | "planned" | "in_progress" | "shipped";
export const planLabels: Record<PlanState, string> = {
  not_planned: "Not planned", not_now: "Not now or declined", planned: "Planned", in_progress: "In progress", shipped: "Shipped",
};
const doneStatus = /^(done|completed|shipped|released|closed|resolved)$/i;
const activeStatus = /progress|review|develop|testing|\bqa\b|doing/i;

/** A problem's plan, from its Jira work and delivery tickets, and when it shipped. */
export function planOf(opportunity: OpportunityView, work: Map<string, ProductContextItemView>): { state: PlanState; shippedAt: string | null } {
  const deliveries = (opportunity.delivery ?? []).filter((item) => item.overall !== "canceled");
  const linked = opportunity.linkedWork;
  const item = linked ? work.get(linked.id) : undefined;
  const done = deliveries.find((delivery) => delivery.overall === "done");
  if (done || item?.demand.completed || (linked && doneStatus.test(linked.status))) {
    return { state: "shipped", shippedAt: done?.updatedAt ?? item?.sourceUpdatedAt ?? item?.updatedAt ?? null };
  }
  if (deliveries.some((delivery) => delivery.overall === "in_progress") || (linked && activeStatus.test(linked.status))) return { state: "in_progress", shippedAt: null };
  if (deliveries.length > 0 || linked) return { state: "planned", shippedAt: null };
  if (opportunity.status === "deferred" || opportunity.status === "rejected") return { state: "not_now", shippedAt: null };
  return { state: "not_planned", shippedAt: null };
}

export function workIndex(items: ProductContextItemView[]) {
  return new Map(items.map((item) => [item.id, item]));
}

const live = (opportunities: OpportunityView[]) => opportunities.filter((item) => item.status !== "merged");

/** The share of reports in the range that sit on problems nobody has planned or decided about. */
export function unplannedDemand(snapshot: Pick<WorkspaceSnapshot, "feedback" | "opportunities" | "productContext">, range: DateRange) {
  const work = workIndex(snapshot.productContext);
  const plans = new Map(live(snapshot.opportunities).map((item) => [item.id, planOf(item, work).state]));
  const grouped = reportsIn(snapshot.feedback, range).filter((item) => item.opportunity && plans.has(item.opportunity.id));
  const unplanned = grouped.filter((item) => plans.get(item.opportunity!.id) === "not_planned").length;
  return { total: grouped.length, unplanned, share: grouped.length ? Math.round((unplanned / grouped.length) * 100) : null };
}

export type Trend = "New" | "Growing" | "Steady" | "Cooling";
export type TopProblem = {
  id: string; title: string; companies: number; previous: number; trend: Trend; arr: number; currency: string | null; plan: PlanState;
};

/** Problems customers reported in the range: most companies first, then the highest impact. */
export function topProblems(snapshot: Pick<WorkspaceSnapshot, "opportunities" | "productContext">, range: DateRange): TopProblem[] {
  const before = previousRange(range);
  const work = workIndex(snapshot.productContext);
  return live(snapshot.opportunities).map((item) => {
    const companies = (span: { start: number; end: number }) => new Set(item.supportingFeedback.filter((report) => inside(report.occurredAt, span)).map((report) => companyKey(report.company)).filter(Boolean)).size;
    const now = companies(range);
    const then = companies(before);
    const trend: Trend = then === 0 ? "New" : now > then ? "Growing" : now < then ? "Cooling" : "Steady";
    return { id: item.id, title: item.title, companies: now, previous: then, trend, arr: item.totalArr, currency: item.currency, plan: planOf(item, work).state, impact: item.impactScore };
  }).filter((item) => item.companies > 0)
    .sort((a, b) => b.companies - a.companies || b.impact - a.impact)
    .map(({ impact: _impact, ...item }) => item);
}

const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const urgencyRank: Record<string, number> = { low: 0, medium: 1, high: 2, immediate: 3 };

/** Reports in the range that customers called serious or urgent: the worst first, then the biggest customers. */
export function urgentReports(feedback: FeedbackView[], range: DateRange) {
  const weight = (item: FeedbackView) => Math.max(severityRank[item.analysis?.severity ?? ""] ?? 0, urgencyRank[item.analysis?.urgency ?? ""] ?? 0);
  return reportsIn(feedback, range).filter((item) => weight(item) >= 2)
    .sort((a, b) => weight(b) - weight(a) || (b.account?.arr ?? 0) - (a.account?.arr ?? 0) || b.occurredAt.localeCompare(a.occurredAt));
}

/** How serious a report is, in words: the higher of its severity and urgency. */
export function seriousness(item: FeedbackView) {
  const severity = item.analysis?.severity ?? "";
  const urgency = item.analysis?.urgency ?? "";
  if (severity === "critical") return "Critical";
  if (urgency === "immediate") return "Needs a fix now";
  if (severity === "high") return "Serious";
  if (urgency === "high") return "Urgent";
  return "";
}

export type AccountAtRisk = {
  key: string; company: string; negative: number; arr: number | null; currency: string | null; segment: string | null; latestId: string; problems: string[];
};

/** Companies with two or more negative reports in the range, biggest first. */
export function accountsAtRisk(feedback: FeedbackView[], range: DateRange): AccountAtRisk[] {
  const groups = new Map<string, FeedbackView[]>();
  for (const item of reportsIn(feedback, range)) {
    if (item.analysis?.sentiment !== "negative" || !companyKey(item.company)) continue;
    const key = companyKey(item.company);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()].filter(([, group]) => group.length >= 2).map(([key, group]) => {
    const latest = [...group].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]!;
    const account = group.find((item) => item.account)?.account ?? null;
    const problems = [...new Set(group.map((item) => item.opportunity?.title).filter((title): title is string => Boolean(title)))];
    return { key, company: latest.company, negative: group.length, arr: account?.arr ?? null, currency: account?.currency ?? null, segment: account?.segment ?? null, latestId: latest.id, problems };
  }).sort((a, b) => (b.arr ?? 0) - (a.arr ?? 0) || b.negative - a.negative);
}

/** Companies reporting in the range, by where their problem stands in Jira. One row per state, always in the same order. */
export function demandByPlan(snapshot: Pick<WorkspaceSnapshot, "feedback" | "opportunities" | "productContext">, range: DateRange) {
  const work = workIndex(snapshot.productContext);
  const plans = new Map(live(snapshot.opportunities).map((item) => [item.id, planOf(item, work).state]));
  const companies = new Map<PlanState, Set<string>>();
  for (const item of reportsIn(snapshot.feedback, range)) {
    const state = item.opportunity ? plans.get(item.opportunity.id) : undefined;
    if (!state || !companyKey(item.company)) continue;
    companies.set(state, (companies.get(state) ?? new Set()).add(companyKey(item.company)));
  }
  return (Object.keys(planLabels) as PlanState[]).map((state) => ({ state: planLabels[state], companies: companies.get(state)?.size ?? 0 }));
}

/** Reports per product area in the range and the period before, for the six busiest areas now. */
export function areaRows(feedback: FeedbackView[], range: DateRange) {
  const count = (span: { start: number; end: number }) => {
    const totals = new Map<string, number>();
    for (const item of reportsIn(feedback, span)) {
      const area = item.analysis?.productArea?.trim();
      if (area) totals.set(area, (totals.get(area) ?? 0) + 1);
    }
    return totals;
  };
  const now = count(range);
  const then = count(previousRange(range));
  const areas = [...now.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([area]) => area);
  return areas.flatMap((area) => [
    { area, period: "This period", reports: now.get(area) ?? 0 },
    { area, period: "Period before", reports: then.get(area) ?? 0 },
  ]);
}

/** Distinct companies reporting in the range, by customer segment (or plan when there is no segment). */
export function segmentRows(feedback: FeedbackView[], range: DateRange) {
  const groups = new Map<string, Set<string>>();
  for (const item of reportsIn(feedback, range)) {
    const segment = item.account?.segment?.trim() || item.account?.plan?.trim();
    if (!segment || !companyKey(item.company)) continue;
    groups.set(segment, (groups.get(segment) ?? new Set()).add(companyKey(item.company)));
  }
  return [...groups.entries()].map(([segment, companies]) => ({ segment, companies: companies.size })).sort((a, b) => b.companies - a.companies).slice(0, 8);
}

/** Problems whose Jira work shipped in the range, and the companies waiting to hear about it. */
export function shippedIn(snapshot: Pick<WorkspaceSnapshot, "opportunities" | "productContext">, range: DateRange) {
  const work = workIndex(snapshot.productContext);
  return live(snapshot.opportunities).map((item) => ({ item, plan: planOf(item, work) }))
    .filter(({ plan }) => plan.state === "shipped" && inside(plan.shippedAt, range))
    .map(({ item, plan }) => ({ id: item.id, title: item.title, shippedAt: plan.shippedAt!, companies: item.affectedAccounts.length, work: item.linkedWork }))
    .sort((a, b) => b.shippedAt.localeCompare(a.shippedAt));
}

/** Finished Jira work that customers keep reporting: the fix may not have landed. */
export function reportedAfterDone(items: ProductContextItemView[]) {
  return items.filter((item) => item.demand.completed && item.demand.newDemandSinceCompletion > 0)
    .sort((a, b) => b.demand.newDemandSinceCompletion - a.demand.newDemandSinceCompletion);
}

/** Median whole days from a problem's first report to each decision made in the range. */
export function daysToDecision(decisions: DecisionView[], opportunities: OpportunityView[], range: DateRange) {
  const firstSeen = new Map(opportunities.map((item) => [item.id, timeOf(item.firstSeenAt)]));
  const days = decisions.filter((item) => !item.mergedInto && inside(item.createdAt, range)).flatMap((item) => {
    const first = firstSeen.get(item.opportunityId);
    const decided = timeOf(item.createdAt);
    return first !== null && first !== undefined && decided !== null ? [Math.max(0, Math.round((decided - first) / dayMs))] : [];
  });
  return { decisions: days.length, median: median(days) };
}

/** Decisions whose revisit condition has been met, the latest per problem. */
export function decisionsToRevisit(decisions: DecisionView[]) {
  const latest = new Map<string, DecisionView>();
  for (const item of decisions) {
    const current = latest.get(item.opportunityId);
    if (!current || item.createdAt > current.createdAt) latest.set(item.opportunityId, item);
  }
  return [...latest.values()].filter((item) => item.needsReview && !item.mergedInto).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

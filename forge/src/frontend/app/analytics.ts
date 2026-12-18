import type { FeedbackView, OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";

// The Home trends, as rows for Atlassian charts. Every chart answers "is it getting better or worse?":
// demand over time, which problems are growing, whether planning keeps up with demand, and how fast
// decisions are made. Pure functions, so they are unit-tested without Jira.

const dayMs = 86_400_000;

export type WindowKey = "12w" | "6m" | "12m";
export const windowOptions: Array<{ value: WindowKey; label: string }> = [
  { value: "12w", label: "Last 12 weeks" },
  { value: "6m", label: "Last 6 months" },
  { value: "12m", label: "Last 12 months" },
];

export type Period = { label: string; start: number; end: number };

/** Weekly periods for 12 weeks, monthly ones for 6 or 12 months; the last one ends today. */
export function periods(key: WindowKey, now = new Date()): Period[] {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const result: Period[] = [];
  if (key === "12w") {
    for (let index = 11; index >= 0; index -= 1) {
      const stop = end.getTime() - index * 7 * dayMs;
      const start = stop - 7 * dayMs + 1;
      result.push({ label: new Date(start).toLocaleDateString("en-US", { month: "short", day: "numeric" }), start, end: stop });
    }
    return result;
  }
  const months = key === "6m" ? 6 : 12;
  for (let index = months - 1; index >= 0; index -= 1) {
    const start = new Date(end.getFullYear(), end.getMonth() - index, 1);
    const stop = new Date(end.getFullYear(), end.getMonth() - index + 1, 1).getTime() - 1;
    result.push({ label: start.toLocaleDateString("en-US", { month: "short", year: "2-digit" }), start: start.getTime(), end: Math.min(stop, end.getTime()) });
  }
  return result;
}

const timeOf = (value: string | null | undefined) => {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(time) ? time : null;
};
const inPeriod = (value: string | null | undefined, period: { start: number; end: number }) => {
  const time = timeOf(value);
  return time !== null && time >= period.start && time <= period.end;
};

type Report = { id: string; company: string; occurredAt: string };

/** Every customer report once: the feedback list, or the problems' reports when the list is empty. */
export function allReports(snapshot: Pick<WorkspaceSnapshot, "feedback" | "opportunities">): Report[] {
  if (snapshot.feedback.length) return snapshot.feedback.map((item: FeedbackView) => ({ id: item.id, company: item.company, occurredAt: item.occurredAt }));
  const seen = new Map<string, Report>();
  snapshot.opportunities.forEach((item) => item.supportingFeedback.forEach((report) => seen.set(report.id, { id: report.id, company: report.company, occurredAt: report.occurredAt })));
  return [...seen.values()];
}

/** New reports and distinct companies reporting, per period. */
export function demandRows(reports: Report[], buckets: Period[]) {
  return buckets.flatMap((period) => {
    const inside = reports.filter((item) => inPeriod(item.occurredAt, period));
    return [
      { period: period.label, series: "Reports", value: inside.length },
      { period: period.label, series: "Companies reporting", value: new Set(inside.map((item) => item.company.trim().toLowerCase()).filter(Boolean)).size },
    ];
  });
}

function percentChange(now: number, before: number) {
  if (before === 0) return now === 0 ? 0 : null;
  return Math.round(((now - before) / before) * 100);
}

/** The last `days` against the `days` before them, as a number and a plain sentence. */
export function compareWindows(values: string[], now = Date.now(), days = 28) {
  const recentStart = now - days * dayMs;
  const previousStart = now - 2 * days * dayMs;
  const recent = values.filter((value) => { const time = timeOf(value); return time !== null && time > recentStart && time <= now; }).length;
  const previous = values.filter((value) => { const time = timeOf(value); return time !== null && time > previousStart && time <= recentStart; }).length;
  return { recent, previous, change: percentChange(recent, previous) };
}

export function changeText(change: number | null, previous: number, days = 28) {
  if (change === null) return `New: none in the ${days} days before`;
  if (change === 0) return previous === 0 ? "None in either period" : `Same as the ${days} days before`;
  return `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}% on the ${days} days before`;
}

export type Momentum = { id: string; title: string; recent: number; previous: number; change: number };

/** Problems by how many more companies reported them in the last `days` than in the `days` before. */
export function growingProblems(opportunities: OpportunityView[], now = Date.now(), days = 28): Momentum[] {
  const recentStart = now - days * dayMs;
  const previousStart = now - 2 * days * dayMs;
  return opportunities.filter((item) => item.status !== "merged").map((item) => {
    const companies = (from: number, to: number) => new Set(item.supportingFeedback.filter((report) => {
      const time = timeOf(report.occurredAt);
      return time !== null && time > from && time <= to;
    }).map((report) => report.company.trim().toLowerCase())).size;
    const recent = companies(recentStart, now);
    const previous = companies(previousStart, recentStart);
    return { id: item.id, title: item.title, recent, previous, change: recent - previous };
  }).filter((item) => item.change > 0).sort((a, b) => b.change - a.change || b.recent - a.recent);
}

export function shortTitle(title: string, length = 40) {
  return title.length > length ? `${title.slice(0, length - 1)}…` : title;
}

/** Reports per period for the given problems, one line each. */
export function problemLines(opportunities: OpportunityView[], ids: string[], buckets: Period[]) {
  const chosen = ids.map((id) => opportunities.find((item) => item.id === id)).filter((item): item is OpportunityView => Boolean(item));
  return buckets.flatMap((period) => chosen.map((item) => ({
    period: period.label, problem: shortTitle(item.title, 32), reports: item.supportingFeedback.filter((report) => inPeriod(report.occurredAt, period)).length,
  })));
}

/** A problem counts as planned once it is committed or has Jira work linked to it. */
const isPlanned = (item: OpportunityView) => item.status === "accepted" || Boolean(item.linkedWork) || item.delivery.length > 0;

/** New reports per period on planned problems against unplanned ones: is planning keeping up? */
export function planningRows(opportunities: OpportunityView[], buckets: Period[]) {
  const live = opportunities.filter((item) => item.status !== "merged");
  return buckets.flatMap((period) => {
    const count = (planned: boolean) => live.filter((item) => isPlanned(item) === planned)
      .reduce((sum, item) => sum + item.supportingFeedback.filter((report) => inPeriod(report.occurredAt, period)).length, 0);
    return [
      { period: period.label, status: "Not planned", reports: count(false) },
      { period: period.label, status: "Committed or in Jira", reports: count(true) },
    ];
  });
}

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Days from a problem's first report to each decision on it. */
function decisionDays(snapshot: Pick<WorkspaceSnapshot, "decisions" | "opportunities">) {
  const byId = new Map(snapshot.opportunities.map((item) => [item.id, item]));
  return snapshot.decisions.flatMap((decision) => {
    const opportunity = byId.get(decision.opportunityId);
    const made = timeOf(decision.createdAt);
    const first = timeOf(opportunity?.firstSeenAt);
    return made !== null && first !== null ? [{ made, days: Math.max(0, (made - first) / dayMs) }] : [];
  });
}

/** Median days to a decision, per period in which decisions were made. */
export function decisionSpeedRows(snapshot: Pick<WorkspaceSnapshot, "decisions" | "opportunities">, buckets: Period[]) {
  const all = decisionDays(snapshot);
  return buckets.flatMap((period) => {
    const value = median(all.filter((item) => item.made >= period.start && item.made <= period.end).map((item) => item.days));
    return value === null ? [] : [{ period: period.label, days: Math.round(value * 10) / 10 }];
  });
}

/** Median days to decide in the last `days`, and in the `days` before. */
export function decisionSpeed(snapshot: Pick<WorkspaceSnapshot, "decisions" | "opportunities">, now = Date.now(), days = 90) {
  const all = decisionDays(snapshot);
  const recent = median(all.filter((item) => item.made > now - days * dayMs && item.made <= now).map((item) => item.days));
  const previous = median(all.filter((item) => item.made > now - 2 * days * dayMs && item.made <= now - days * dayMs).map((item) => item.days));
  return { recent, previous };
}

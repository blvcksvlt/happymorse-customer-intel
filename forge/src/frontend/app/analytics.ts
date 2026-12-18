import type { FeedbackView, OpportunityView, WorkspaceSnapshot } from "../../shared/contracts";

// The Home trends, as rows for Atlassian charts. One date range drives every chart and number, and
// each is compared with the period of the same length just before it. Pure functions, so they are
// unit-tested without Jira.

const dayMs = 86_400_000;

export type RangeKey = "3d" | "thisWeek" | "lastWeek" | "30d" | "custom";
export const rangeOptions: Array<{ value: RangeKey; label: string }> = [
  { value: "3d", label: "Last 3 days" },
  { value: "thisWeek", label: "This week" },
  { value: "lastWeek", label: "Last week" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Custom range" },
];

/** A span of whole local days, and how to name it in a sentence ("in the last 3 days"). */
export type DateRange = { start: number; end: number; label: string };
export type Period = { label: string; start: number; end: number };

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

/** Days for ranges up to a month, weeks up to six months, months beyond. */
export function buckets(range: DateRange): Period[] {
  const days = Math.round((range.end - range.start + 1) / dayMs);
  const result: Period[] = [];
  if (days <= 182) {
    const step = days <= 31 ? 1 : 7;
    for (let start = range.start; start <= range.end; start = addDays(start, step)) {
      result.push({ label: shortDate(start), start, end: Math.min(addDays(start, step) - 1, range.end) });
    }
    return result;
  }
  for (let month = new Date(range.start); month.getTime() <= range.end; month = new Date(month.getFullYear(), month.getMonth() + 1, 1)) {
    const start = Math.max(month.getTime(), range.start);
    const end = Math.min(new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime() - 1, range.end);
    result.push({ label: month.toLocaleDateString("en-US", { month: "short", year: "2-digit" }), start, end });
  }
  return result;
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

/** New reports and distinct companies reporting, per period. */
export function demandRows(reports: Report[], periods: Period[]) {
  return periods.flatMap((period) => {
    const within = reports.filter((item) => inside(item.occurredAt, period));
    return [
      { period: period.label, series: "Reports", value: within.length },
      { period: period.label, series: "Companies reporting", value: new Set(within.map((item) => companyKey(item.company)).filter(Boolean)).size },
    ];
  });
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

export type Momentum = { id: string; title: string; recent: number; previous: number; newCompanies: number; returning: number };

/** Problems that more companies reported in the range than in the period before, most growth first. */
export function growingProblems(opportunities: OpportunityView[], range: DateRange): Momentum[] {
  const before = previousRange(range);
  return opportunities.filter((item) => item.status !== "merged").map((item) => {
    const companies = (span: { start: number; end: number }) => new Set(item.supportingFeedback.filter((report) => inside(report.occurredAt, span)).map((report) => companyKey(report.company)).filter(Boolean));
    const now = companies(range);
    const then = companies(before);
    const returning = [...now].filter((company) => then.has(company)).length;
    return { id: item.id, title: item.title, recent: now.size, previous: then.size, newCompanies: now.size - returning, returning };
  }).filter((item) => item.recent > item.previous).sort((a, b) => (b.recent - b.previous) - (a.recent - a.previous) || b.recent - a.recent);
}

export function shortTitle(title: string, length = 40) {
  return title.length > length ? `${title.slice(0, length - 1)}…` : title;
}

/** One bar per growing problem: companies new to it in the range, stacked on companies that also reported it before. */
export function growthRows(items: Momentum[]) {
  return items.flatMap((item) => [
    { problem: shortTitle(item.title, 36), kind: "New companies", companies: item.newCompanies },
    { problem: shortTitle(item.title, 36), kind: "Also reported before", companies: item.returning },
  ]);
}

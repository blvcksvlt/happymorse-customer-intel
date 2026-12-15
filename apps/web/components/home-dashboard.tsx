"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { OpportunityView, ProductContextItemView, WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { MorseLoader } from "@happymorse/design-system";
import { formatMoney, WorkspaceStatus, type Navigate } from "./pm-workflow";
import { useWorkspaceSnapshot } from "./use-workspace";
import WorkspaceSetupChecklist from "./workspace-setup-checklist";
import dateStyles from "@happymorse/design-system/modules/analytics-date-filter.module.css";

const trendTones = ["blue", "purple", "gold", "coral"] as const;
const dayMs = 86_400_000;

type DateRangeKey = "today" | "yesterday" | "7d" | "28d" | "90d" | "year" | "all" | "custom";
type DateRange = { key: DateRangeKey; label: string; start: string | null; end: string | null };

function localDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function presetDateRange(key: Exclude<DateRangeKey, "custom">, now = new Date()): DateRange {
  const end = localDateInput(now);
  if (key === "all") return { key, label: "All time", start: null, end: null };
  if (key === "year") return { key, label: "This year", start: `${now.getFullYear()}-01-01`, end };
  if (key === "today") return { key, label: "Today", start: end, end };
  if (key === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const date = localDateInput(yesterday);
    return { key, label: "Yesterday", start: date, end: date };
  }
  const days = key === "7d" ? 7 : key === "28d" ? 28 : 90;
  const start = new Date(now);
  start.setDate(start.getDate() - days + 1);
  return { key, label: `Last ${days} days`, start: localDateInput(start), end };
}

function dateBoundary(value: string, end = false) {
  const date = new Date(`${value}T00:00:00`);
  if (end) date.setHours(23, 59, 59, 999);
  return date;
}

function withinRange(value: string | null | undefined, range: DateRange) {
  if (!value) return false;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return false;
  return (!range.start || time >= dateBoundary(range.start).getTime())
    && (!range.end || time <= dateBoundary(range.end, true).getTime());
}

function formatRangeDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(dateBoundary(value));
}

function AnalyticsDateFilter({ value, onChange }: { value: DateRange; onChange: (range: DateRange) => void }) {
  const [open, setOpen] = useState(false);
  const [customStart, setCustomStart] = useState(value.start ?? localDateInput(new Date(Date.now() - 27 * dayMs)));
  const [customEnd, setCustomEnd] = useState(value.end ?? localDateInput(new Date()));
  const root = useRef<HTMLDivElement>(null);
  const today = localDateInput(new Date());

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const detail = value.start && value.end ? `${formatRangeDate(value.start)} – ${formatRangeDate(value.end)}` : "All available data";
  const choosePreset = (key: Exclude<DateRangeKey, "custom">) => {
    const next = presetDateRange(key);
    onChange(next);
    if (next.start) setCustomStart(next.start);
    if (next.end) setCustomEnd(next.end);
    setOpen(false);
  };
  const applyCustom = () => {
    if (!customStart || !customEnd || customStart > customEnd) return;
    onChange({ key: "custom", label: "Custom", start: customStart, end: customEnd });
    setOpen(false);
  };

  return <div className={dateStyles.root} ref={root}>
    <button type="button" className={dateStyles.trigger} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1v2M13 1v2M1.5 6h13M3 3h10a1.5 1.5 0 0 1 1.5 1.5v9H1.5v-9A1.5 1.5 0 0 1 3 3Z" /></svg>
      <span><small>Date range</small><b>{value.label}</b><em>{detail}</em></span><i aria-hidden="true">⌄</i>
    </button>
    {open && <div className={dateStyles.menu} role="dialog" aria-label="Choose analytics date range">
      <div className={dateStyles.presets} role="listbox" aria-label="Preset date ranges">
        {(["today", "yesterday", "7d", "28d", "90d", "year", "all"] as const).map((key) => {
          const range = presetDateRange(key);
          return <button type="button" role="option" aria-selected={value.key === key} key={key} onClick={() => choosePreset(key)}><span>{range.label}</span>{value.key === key && <b aria-hidden="true">✓</b>}</button>;
        })}
      </div>
      <div className={dateStyles.custom}>
        <b>Custom range</b>
        <label><span>Start date</span><input type="date" max={customEnd || today} value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label>
        <label><span>End date</span><input type="date" min={customStart} max={today} value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label>
        <button type="button" className={`primary-action ${dateStyles.apply}`} disabled={!customStart || !customEnd || customStart > customEnd} onClick={applyCustom}>Apply</button>
      </div>
    </div>}
  </div>;
}

function snapshotForRange(snapshot: WorkspaceSnapshot, range: DateRange): WorkspaceSnapshot {
  if (!range.start && !range.end) return snapshot;
  const feedback = snapshot.feedback.filter((item) => withinRange(item.occurredAt, range));
  const opportunities = snapshot.opportunities.flatMap((item) => {
    const supportingFeedback = item.supportingFeedback.filter((evidence) => withinRange(evidence.occurredAt, range));
    if (supportingFeedback.length === 0) return [];
    const affectedAccounts = [...new Set(supportingFeedback.map((evidence) => evidence.company).filter(Boolean))];
    const totalArr = [...new Map(supportingFeedback.filter((evidence) => evidence.arr !== null).map((evidence) => [evidence.company, evidence.arr ?? 0])).values()].reduce((sum, value) => sum + value, 0);
    const evidenceShare = supportingFeedback.length / Math.max(1, item.supportingFeedback.length);
    return [{ ...item, supportingFeedback, feedbackCount: supportingFeedback.length, affectedAccounts, totalArr, impactScore: item.impactScore * evidenceShare }];
  });
  const rangedFeedbackByWork = new Map<string, typeof feedback>();
  feedback.forEach((item) => item.matchedContext.forEach((context) => {
    const matches = rangedFeedbackByWork.get(context.id) ?? [];
    matches.push(item);
    rangedFeedbackByWork.set(context.id, matches);
  }));
  const productContext = snapshot.productContext.map((item) => {
    const matches = rangedFeedbackByWork.get(item.id) ?? [];
    const accounts = [...new Map(matches.map((feedbackItem) => [feedbackItem.company, feedbackItem.account?.arr ?? 0])).entries()];
    return { ...item, feedbackCount: matches.length, affectedAccounts: accounts.map(([company]) => company), demand: { ...item.demand, accountCount: accounts.length, totalArr: accounts.reduce((sum, [, arr]) => sum + arr, 0), lastEvidenceAt: matches.map((match) => match.occurredAt).sort().at(-1) ?? null, newDemandSinceCompletion: item.demand.completed ? matches.length : 0 } };
  });
  return {
    ...snapshot,
    feedback,
    opportunities,
    inbox: opportunities.filter((item) => item.inboxState),
    decisionCards: snapshot.decisionCards.filter((item) => withinRange(item.occurredAt, range)),
    matchReviews: snapshot.matchReviews.filter((item) => withinRange(item.createdAt, range)),
    decisions: snapshot.decisions.filter((item) => withinRange(item.createdAt, range)),
    productContext,
  };
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function EmptyAnalytics({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  return <div className="hm-analytics-empty">
    <span aria-hidden="true"><i /><i /><i /></span>
    <p>{message}</p>
    {action && onAction && <button type="button" className="secondary-action" onClick={onAction}>{action} →</button>}
  </div>;
}

function AnalyticsCard({ title, description, wide, children }: { title: string; description: string; wide?: boolean; children: ReactNode }) {
  return <section className={`hm-analytics-card${wide ? " wide" : ""}`}>
    <header><div><h2>{title}</h2><p>{description}</p></div></header>
    <div className="hm-analytics-card-body">{children}</div>
  </section>;
}

function ProblemTrends({ opportunities, range, onNavigate }: { opportunities: OpportunityView[]; range: DateRange; onNavigate: Navigate }) {
  const [activePoint, setActivePoint] = useState<{
    title: string;
    value: number;
    period: string;
    tone: typeof trendTones[number];
    x: number;
    y: number;
    alignment: "start" | "center" | "end";
  } | null>(null);
  const problems = opportunities
    .filter((item) => item.supportingFeedback.length > 0)
    .sort((a, b) => b.feedbackCount - a.feedbackCount)
    .slice(0, 4);
  if (problems.length === 0) return <EmptyAnalytics message={`No customer-problem activity was recorded for ${range.label.toLowerCase()}.`} action="View feedback" onAction={() => onNavigate("Customer Feedback", undefined, "feedback")} />;

  const evidenceTimes = problems.flatMap((problem) => problem.supportingFeedback.map((item) => new Date(item.occurredAt).getTime())).filter(Number.isFinite);
  const domainStart = range.start ? dateBoundary(range.start).getTime() : Math.min(...evidenceTimes);
  const domainEnd = range.end ? dateBoundary(range.end, true).getTime() : Math.max(...evidenceTimes);
  const span = Math.max(dayMs, domainEnd - domainStart + 1);
  const bucketCount = Math.min(8, Math.max(2, Math.ceil(span / dayMs)));
  const bucketSize = span / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, index) => new Date(domainStart + index * bucketSize));

  const series = problems.map((problem) => ({
    problem,
    values: buckets.map((bucket, index) => {
      const start = bucket.getTime();
      const end = index === bucketCount - 1 ? domainEnd + 1 : domainStart + (index + 1) * bucketSize;
      return new Set(problem.supportingFeedback.filter((item) => {
        const date = new Date(item.occurredAt).getTime();
        return date >= start && date < end;
      }).map((item) => item.company)).size;
    }),
  }));
  const maximum = Math.max(1, ...series.flatMap((item) => item.values));
  const yTicks = [...new Set([0, Math.ceil(maximum / 2), maximum])];
  const x = (index: number) => 44 + index * (568 / Math.max(1, bucketCount - 1));
  const y = (value: number) => 176 - (value / maximum) * 132;
  const formatBucket = (date: Date) => new Intl.DateTimeFormat(undefined, span > 366 * dayMs ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" }).format(date);
  const formatPeriod = (index: number) => {
    const start = buckets[index];
    const endTime = (index === bucketCount - 1 ? domainEnd + 1 : domainStart + (index + 1) * bucketSize) - 1;
    const end = new Date(Math.max(start.getTime(), endTime));
    const startLabel = formatBucket(start);
    const endLabel = formatBucket(end);
    return startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
  };

  return <div className="hm-trend-chart">
    <div className="hm-trend-plot">
      <div className="hm-trend-canvas">
        <svg viewBox="0 0 640 218" role="img" aria-label={`Distinct companies over time for ${problems.length} customer problems`}>
          <text x="44" y="18" className="hm-chart-axis-title">Companies per interval</text>
          {yTicks.map((tick) => <g key={tick}><line x1="44" x2="612" y1={y(tick)} y2={y(tick)} className="hm-chart-grid" /><text x="34" y={y(tick) + 3} textAnchor="end">{tick}</text></g>)}
          {series.map((item, toneIndex) => <polyline key={item.problem.id} className={`hm-chart-line hm-chart-${trendTones[toneIndex]}`} vectorEffect="non-scaling-stroke" points={item.values.map((value, index) => `${x(index)},${y(value)}`).join(" ")} />)}
          {series.flatMap((item, toneIndex) => item.values.map((value, index) => {
            const point = {
              title: item.problem.title,
              value,
              period: formatPeriod(index),
              tone: trendTones[toneIndex],
              x: x(index),
              y: y(value),
              alignment: index === 0 ? "start" as const : index === bucketCount - 1 ? "end" as const : "center" as const,
            };
            const label = `${point.title}: ${value} ${value === 1 ? "company" : "companies"}, ${point.period}`;
            return <g key={`${item.problem.id}:${index}`} className="hm-chart-point" tabIndex={0} role="img" aria-label={label} onPointerEnter={() => setActivePoint(point)} onPointerLeave={() => setActivePoint(null)} onFocus={() => setActivePoint(point)} onBlur={() => setActivePoint(null)}>
              <circle className={`hm-chart-dot hm-chart-${point.tone}`} cx={point.x} cy={point.y} r="4" />
              <circle className="hm-chart-hit" cx={point.x} cy={point.y} r="12" />
            </g>;
          }))}
          <text x="44" y="207">{formatBucket(buckets[0])}</text><text x="328" y="207" textAnchor="middle">{formatBucket(buckets[Math.floor((bucketCount - 1) / 2)])}</text><text x="612" y="207" textAnchor="end">{formatBucket(new Date(domainEnd))}</text>
        </svg>
        {activePoint && <div className={`hm-chart-tooltip hm-chart-tooltip-${activePoint.alignment} hm-chart-${activePoint.tone}`} aria-hidden="true" style={{ "--hm-tooltip-x": `${(activePoint.x / 640) * 100}%`, "--hm-tooltip-y": `${(activePoint.y / 218) * 100}%` } as CSSProperties}>
          <b>{activePoint.title}</b>
          <span>{activePoint.value} {activePoint.value === 1 ? "company" : "companies"}</span>
          <small>{activePoint.period}</small>
        </div>}
      </div>
      <p>Each point is the number of distinct companies reporting that problem during the interval.</p>
    </div>
    <div className="hm-chart-legend"><header><span>Problem</span><span>Companies in period</span></header>{series.map((item, index) => <button type="button" key={item.problem.id} onClick={() => onNavigate("Customer Problems", item.problem.id)}><i className={`hm-chart-${trendTones[index]}`} /><span>{item.problem.title}</span><b>{item.problem.affectedAccounts.length || new Set(item.problem.supportingFeedback.map((feedback) => feedback.company)).size}</b></button>)}</div>
  </div>;
}

function ImpactRanking({ opportunities, onNavigate }: { opportunities: OpportunityView[]; onNavigate: Navigate }) {
  const ranked = [...opportunities].sort((a, b) => b.impactScore - a.impactScore).slice(0, 6);
  if (ranked.length === 0) return <EmptyAnalytics message="Impact rankings will appear once customer feedback has been grouped into customer problems." action="View feedback" onAction={() => onNavigate("Customer Feedback")} />;
  const max = Math.max(1, ...ranked.map((item) => item.impactScore));
  return <ol className="hm-ranking-chart">{ranked.map((item) => {
    const accounts = item.affectedAccounts.length || new Set(item.supportingFeedback.map((feedback) => feedback.company)).size;
    const arr = formatMoney(item.totalArr, item.currency);
    const tooltip = `Impact score: ${Math.round(item.impactScore)} of 100 · ${accounts} ${accounts === 1 ? "company" : "companies"}${arr ? ` · ${arr} ARR` : ""}`;
    return <li key={item.id}><button type="button" data-hm-chart-tooltip={tooltip} aria-label={`${item.title}. ${tooltip}`} onClick={() => onNavigate("Customer Problems", item.id)}><span><b>{item.title}</b><small>{accounts} {accounts === 1 ? "company" : "companies"}{arr ? ` · ${arr} ARR` : ""}</small></span><em>{Math.round(item.impactScore)}</em></button><span className="hm-ranking-track"><i style={{ "--hm-chart-value": `${(item.impactScore / max) * 100}%` } as CSSProperties} /></span></li>;
  })}</ol>;
}

type CoverageBucket = { key: string; label: string; value: number };

function workStage(item: ProductContextItemView) {
  if (item.demand.completed || /done|complete|shipped|released|closed/i.test(item.status)) return "shipped";
  if (/progress|started|doing|development|active/i.test(item.status)) return "in-progress";
  if (/planned|roadmap|scheduled|cycle|quarter|q[1-4]/i.test(item.status)) return "planned";
  return "backlog";
}

function DemandCoverage({ snapshot, onNavigate }: { snapshot: WorkspaceSnapshot; onNavigate: Navigate }) {
  const buckets: CoverageBucket[] = [
    { key: "uncovered", label: "No linked work", value: snapshot.opportunities.filter((item) => !item.linkedWork).reduce((sum, item) => sum + (item.affectedAccounts.length || 1), 0) },
    { key: "backlog", label: "Backlog", value: 0 },
    { key: "planned", label: "Planned", value: 0 },
    { key: "in-progress", label: "In progress", value: 0 },
    { key: "shipped", label: "Shipped", value: 0 },
  ];
  snapshot.productContext.forEach((item) => {
    if (item.demand.accountCount <= 0) return;
    const bucket = buckets.find((candidate) => candidate.key === workStage(item));
    if (bucket) bucket.value += item.demand.accountCount;
  });
  const total = buckets.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) return <EmptyAnalytics message="Plan coverage will appear once customer feedback is linked to product work." action="Add product work" onAction={() => onNavigate("Product Backlog", undefined, "product-context")} />;
  return <div className="hm-coverage-chart"><div className="hm-coverage-stack" aria-label={`Demand across ${total} company-work relationships`}>{buckets.filter((item) => item.value > 0).map((item) => {
    const percentage = Math.round((item.value / total) * 100);
    const tooltip = `${item.label}: ${item.value} ${item.value === 1 ? "company-work relationship" : "company-work relationships"} · ${percentage}% of demand`;
    return <button type="button" key={item.key} className={`hm-coverage-${item.key}`} style={{ "--hm-chart-value": `${(item.value / total) * 100}%` } as CSSProperties} data-hm-chart-tooltip={tooltip} aria-label={tooltip} onClick={() => onNavigate(item.key === "uncovered" ? "Customer Problems" : "Product Backlog")} />;
  })}</div><ul>{buckets.map((item) => <li key={item.key}><i className={`hm-coverage-${item.key}`} /><span>{item.label}</span><b>{item.value}</b></li>)}</ul></div>;
}

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function DecisionFlow({ snapshot, onNavigate }: { snapshot: WorkspaceSnapshot; onNavigate: Navigate }) {
  if (snapshot.decisions.length === 0) return <EmptyAnalytics message="Decision analytics will appear after you commit, defer, or decline your first customer problem." action="Review Decision Inbox" onAction={() => onNavigate("Decision Inbox")} />;
  const counts = [
    { key: "accepted", label: "Committed", value: snapshot.decisions.filter((item) => item.decision === "accepted").length },
    { key: "deferred", label: "Not now", value: snapshot.decisions.filter((item) => item.decision === "deferred").length },
    { key: "rejected", label: "Declined", value: snapshot.decisions.filter((item) => item.decision === "rejected").length },
  ];
  const opportunityById = new Map(snapshot.opportunities.map((item) => [item.id, item]));
  const cycleTimes = snapshot.decisions.flatMap((item) => {
    const opportunity = opportunityById.get(item.opportunityId);
    if (!opportunity) return [];
    return [Math.max(0, (new Date(item.createdAt).getTime() - new Date(opportunity.firstSeenAt).getTime()) / 86_400_000)];
  });
  const medianDays = median(cycleTimes);
  const oldestOpen = snapshot.opportunities.filter((item) => !item.latestDecision).reduce<number | null>((oldest, item) => {
    const age = Math.max(0, (Date.now() - new Date(item.firstSeenAt).getTime()) / 86_400_000);
    return oldest === null || age > oldest ? age : oldest;
  }, null);
  return <div className="hm-decision-chart"><div className="hm-decision-stack" aria-label={`Outcome of ${snapshot.decisions.length} decisions`}>{counts.filter((item) => item.value > 0).map((item) => {
    const percentage = Math.round((item.value / snapshot.decisions.length) * 100);
    const tooltip = `${item.label}: ${item.value} ${item.value === 1 ? "decision" : "decisions"} · ${percentage}% of decisions`;
    return <span key={item.key} className={`hm-decision-${item.key}`} style={{ "--hm-chart-value": `${(item.value / snapshot.decisions.length) * 100}%` } as CSSProperties} data-hm-chart-tooltip={tooltip} tabIndex={0} role="img" aria-label={tooltip} />;
  })}</div><ul>{counts.map((item) => <li key={item.key}><i className={`hm-decision-${item.key}`} /><span>{item.label}</span><b>{item.value}</b></li>)}</ul><div className="hm-decision-metrics"><span><small>Median time to decision</small><b>{medianDays === null ? "—" : `${Math.round(medianDays)}d`}</b></span><span><small>Oldest undecided problem</small><b>{oldestOpen === null ? "—" : `${Math.round(oldestOpen)}d`}</b></span><span><small>Needs review</small><b>{snapshot.decisions.filter((item) => item.needsReview).length}</b></span></div></div>;
}

function PostShipDemand({ items, onNavigate }: { items: ProductContextItemView[]; onNavigate: Navigate }) {
  const shipped = items.filter((item) => item.demand.completed && item.feedbackCount > 0).sort((a, b) => b.feedbackCount - a.feedbackCount).slice(0, 5);
  if (shipped.length === 0) return <EmptyAnalytics message="No new feedback for shipped work was recorded in this date range." action="View product work" onAction={() => onNavigate("Product Backlog")} />;
  const maximum = Math.max(1, ...shipped.map((item) => item.feedbackCount));
  return <ol className="hm-postship-chart">{shipped.map((item) => {
    const tooltip = `${item.feedbackCount} new customer ${item.feedbackCount === 1 ? "report" : "reports"} after this work was shipped`;
    return <li key={item.id}><button type="button" onClick={() => onNavigate("Product Backlog", item.id)}>{item.title}</button><div><span data-hm-chart-tooltip={tooltip} tabIndex={0} aria-label={`${item.title}. ${tooltip}`}><small>New reports</small><i className="after" style={{ "--hm-chart-value": `${(item.feedbackCount / maximum) * 100}%` } as CSSProperties} /><b>{item.feedbackCount}</b></span></div></li>;
  })}</ol>;
}

export default function HomeDashboard({ workspace, onNavigate }: { workspace: string; onNavigate: Navigate }) {
  const { snapshot, error, load, request } = useWorkspaceSnapshot();
  const [dateRange, setDateRange] = useState<DateRange>(() => presetDateRange("all"));
  const analyticsSnapshot = useMemo(() => snapshot ? snapshotForRange(snapshot, dateRange) : null, [snapshot, dateRange]);
  const setupComplete = Boolean(snapshot && snapshot.productContext.length > 0 && snapshot.feedback.length > 0);
  const needsDecision = snapshot?.decisionCards.length ?? 0;
  const affectedCompanies = snapshot ? new Set(snapshot.feedback.map((item) => item.company).filter(Boolean)).size : 0;

  return <div className="workspace-view hm-home-dashboard">
    <header className="hm-home-head" data-walkthrough="home-header">
      <div><p className="home-kicker">Home · {workspace}</p><h1>{greeting()}.</h1><p>Your customer-demand picture, product coverage, and decision health in one place.</p></div>
      {snapshot && <WorkspaceStatus snapshot={snapshot} request={request} onRefresh={load} onNavigate={onNavigate} />}
    </header>
    {error ? <div className="workflow-error" role="alert">{error} <button type="button" className="pm-link" onClick={() => load().catch(() => undefined)}>Try again</button></div>
      : !snapshot ? <div className="workflow-loading"><MorseLoader label="Loading your workspace…" /></div>
        : <div className="hm-home-scroll">
          {!setupComplete && <details className="hm-home-setup" data-walkthrough="home-setup" open><summary><span>Finish setting up your workspace</span><small>Complete these steps before relying on your analytics</small><i aria-hidden="true">⌄</i></summary><WorkspaceSetupChecklist snapshot={snapshot} onNavigate={onNavigate} /></details>}
          <section className="hm-home-kpis" data-walkthrough="home-summary" aria-label="Workspace summary">
            <button type="button" onClick={() => onNavigate("Decision Inbox")}><span>Needs your decision</span><b>{needsDecision}</b><small>{needsDecision === 0 ? "Nothing waiting" : "Open ranked questions"}</small></button>
            <button type="button" onClick={() => onNavigate("Customer Feedback")}><span>Customer feedback</span><b>{snapshot.feedback.length}</b><small>From {affectedCompanies} {affectedCompanies === 1 ? "company" : "companies"}</small></button>
            <button type="button" onClick={() => onNavigate("Customer Problems")}><span>Customer problems</span><b>{snapshot.opportunities.length}</b><small>{snapshot.opportunities.filter((item) => item.trend === "growing").length} growing</small></button>
            <button type="button" onClick={() => onNavigate("Product Backlog")}><span>Product work</span><b>{snapshot.productContext.length}</b><small>{snapshot.productContext.filter((item) => item.demand.accountCount > 0).length} with demand</small></button>
          </section>
          <div className="hm-analytics-heading"><div><p className="home-kicker">CUSTOMER DEMAND</p><h2>What needs attention</h2><p>Charts use customer evidence and decisions from the selected period. Product-work stages show their current status.</p></div><AnalyticsDateFilter value={dateRange} onChange={setDateRange} /></div>
          {analyticsSnapshot && <div className="hm-analytics-grid" data-walkthrough="home-analytics">
            <AnalyticsCard title="Customer-problem trends" description="Distinct companies reporting each leading problem across the selected period." wide><ProblemTrends opportunities={analyticsSnapshot.opportunities} range={dateRange} onNavigate={onNavigate} /></AnalyticsCard>
            <AnalyticsCard title="Problem-impact ranking" description="The highest-impact problems in the selected period using companies, ARR, severity, recency, and trend."><ImpactRanking opportunities={analyticsSnapshot.opportunities} onNavigate={onNavigate} /></AnalyticsCard>
            <AnalyticsCard title="Demand-to-plan coverage" description="Where demand recorded in the selected period sits across current product-work stages."><DemandCoverage snapshot={analyticsSnapshot} onNavigate={onNavigate} /></AnalyticsCard>
            <AnalyticsCard title="Decision flow and ageing" description="Decisions made in the selected period, their cycle time, and unresolved problems with activity in that period."><DecisionFlow snapshot={analyticsSnapshot} onNavigate={onNavigate} /></AnalyticsCard>
            <AnalyticsCard title="Post-ship demand" description="New feedback in the selected period linked to work that is currently marked shipped."><PostShipDemand items={analyticsSnapshot.productContext} onNavigate={onNavigate} /></AnalyticsCard>
          </div>}
        </div>}
  </div>;
}

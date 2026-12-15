"use client";

import { useState } from "react";
import { Badge as Pill } from "@happymorse/design-system";
import type {
  OpportunityView,
  ProductContextItemView,
  WorkspaceSnapshot,
} from "@happymorse/product-intelligence/contracts";
import type { WorkspaceSectionName } from "@/lib/workspace-navigation";
import { safeExternalUrl } from "@/lib/safe-url";

export type Request = (body: unknown) => Promise<unknown>;
export type Refresh = () => Promise<void>;
export type Navigate = (section: WorkspaceSectionName, focusId?: string, action?: "product-context" | "feedback") => void;

export function BackNavigation({ section, label = section, onNavigate, onBeforeNavigate }: {
  section: WorkspaceSectionName;
  label?: string;
  onNavigate: Navigate;
  onBeforeNavigate?: () => void;
}) {
  const href = `/home?section=${encodeURIComponent(section)}`;
  return <a className="hm-back-button" href={href} aria-label={`Back to ${label}`} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onBeforeNavigate?.();
    onNavigate(section);
  }}><span aria-hidden="true" className="hm-back-button-icon">←</span><span>{label}</span></a>;
}

// Product-manager language for internal states. Engineering terms never reach the screen.
const plainLabels: Record<string, string> = {
  emerging: "Watching",
  needs_review: "Needs a decision",
  reconsider: "Decision revisit",
  merged: "Merged",
  accepted: "Committed",
  rejected: "Declined",
  deferred: "Not now",
  new: "New",
  growing: "Growing",
  steady: "Steady",
  cooling: "Quiet",
  PASS: "Confirmed",
  FAIL: "Not confirmed",
  NEEDS_REVIEW: "Unsure",
  completed: "Processed",
  complete: "Processed",
  processing: "Processing",
  pending: "Queued",
  failed: "Needs attention",
  cancelled: "Stopped",
  indexed: "Searchable",
  known_bug: "Known bug",
  backlog_item: "Backlog item",
  roadmap_item: "Roadmap item",
  existing_work: "Existing work",
  product_area: "Product area",
  product_strategy: "Product strategy",
  work_item: "Work item",
  ai_generated: "AI generated",
  ai_revision: "AI revision",
  manual_edit: "Manual edit",
};

export function plainLabel(value: string) {
  return plainLabels[value] ?? value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

export function formatMoney(value: number | null | undefined, currency?: string | null) {
  if (!value) return null;
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  if (value >= 1_000_000) return `${symbol}${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${symbol}${Math.round(value / 1_000)}k`;
  return `${symbol}${Math.round(value)}`;
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

function useAction(request: Request, onRefresh: Refresh) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function run(key: string, body: unknown) {
    setBusy(key); setError("");
    try {
      const result = await request(body);
      await onRefresh();
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The action could not be completed");
      return null;
    } finally { setBusy(""); }
  }
  return { busy, error, run, setError };
}

export function ImpactScore({ score, trend }: { score: number; trend: string }) {
  const tone = score >= 75 ? "critical" : score >= 50 ? "high" : score >= 30 ? "medium" : "low";
  return <span className={`pm-impact pm-impact-${tone}`} title="Impact score (0–100): companies, ARR, severity, recency, and trend">
    <b>{Math.round(score)}</b>{trend === "growing" ? <small>↑ Growing</small> : trend === "new" ? <small>New</small> : trend === "cooling" ? <small>Quiet</small> : null}
  </span>;
}

export function WhyRanked({ opportunity }: { opportunity: OpportunityView }) {
  const segments = Object.entries(opportunity.impact.segments);
  return <details className="pm-why">
    <summary>Why is this ranked here?</summary>
    <ul>{opportunity.impact.explanation.map((line) => <li key={line}>{line}</li>)}</ul>
    {segments.length > 0 && <p><b>Segments:</b> {segments.map(([segment, count]) => `${segment} ${count}`).join(" · ")}</p>}
  </details>;
}

export type AttachTarget = { key: string; type: "opportunity" | "product_context"; id: string; label: string };

export function attachTargetsFor(snapshot: WorkspaceSnapshot): AttachTarget[] {
  return [
    ...snapshot.opportunities.map((item) => ({ key: `opportunity:${item.id}`, type: "opportunity" as const, id: item.id, label: `Opportunity · ${item.title}` })),
    ...snapshot.productContext.filter((item) => item.type !== "product_area" && item.type !== "product_strategy")
      .map((item) => ({ key: `product_context:${item.id}`, type: "product_context" as const, id: item.id, label: `${plainLabel(item.type)} · ${item.title} (${item.status})` })),
  ];
}

// Customer demand on linked work, with a PM-approved push of the evidence summary to Linear.
export function LinkedWorkDemand({ opportunity, snapshot, request, onRefresh }: { opportunity: OpportunityView; snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh }) {
  const items = opportunity.relatedContext
    .map((related) => snapshot.productContext.find((item) => item.id === related.id))
    .filter((item): item is ProductContextItemView => Boolean(item));
  if (items.length === 0) return null;
  return <section className="pm-linked-work">
    <div className="inline-title"><h3>Linked Product Backlog items</h3><span>{items.length} linked</span></div>
    {items.map((item) => <WorkDemandRow key={item.id} item={item} request={request} onRefresh={onRefresh} />)}
  </section>;
}

export function WorkDemandRow({ item, request, onRefresh }: { item: ProductContextItemView; request: Request; onRefresh: Refresh }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction(request, onRefresh);
  const demand = item.demand;
  return <div className="pm-work-row">
    <div>
      <div className="pm-work-title"><Pill tone={item.type === "known_bug" ? "coral" : "blue"}>{plainLabel(item.type)}</Pill><b>{demand.identifier ? `${demand.identifier} ` : ""}{item.title}</b>{safeExternalUrl(item.url) && <a href={safeExternalUrl(item.url)!} target="_blank" rel="noreferrer">Open ↗</a>}</div>
      <p>{item.feedbackCount} customer {item.feedbackCount === 1 ? "request" : "requests"} from {demand.accountCount} {demand.accountCount === 1 ? "account" : "accounts"}{demand.totalArr ? ` · ${formatMoney(demand.totalArr, demand.currency)} ARR` : ""} · Status {item.status}</p>
      {item.planningSummary && <p className="pm-muted">{item.planningSummary}{item.planning?.estimate ? ` · ${item.planning.estimate} point estimate` : ""}</p>}
      {demand.completed && demand.newDemandSinceCompletion > 0 && <p className="pm-warning">{demand.newDemandSinceCompletion} new {demand.newDemandSinceCompletion === 1 ? "report" : "reports"} since this was marked {item.status} — possible regression or unmet need.</p>}
      {demand.pushedAt && <p className="pm-muted">Evidence shared to Linear {formatDate(demand.pushedAt)} ({demand.pushedFeedbackCount} requests){demand.evidenceChangedSincePush ? " — new evidence since then." : "."}</p>}
    </div>
    {item.source === "linear" && item.feedbackCount > 0 && (confirming
      ? <div className="pm-confirm"><span>Add a customer evidence summary comment to this Linear issue?</span><button className="secondary-action" onClick={() => setConfirming(false)}>Cancel</button><button className="teal-action" disabled={!!busy} onClick={async () => { await run("push", { action: "push-linear-evidence", contextItemId: item.id, approvalConfirmed: true }); setConfirming(false); }}>{busy === "push" ? "Sharing…" : "Share to Linear"}</button></div>
      : <button className="secondary-action" onClick={() => setConfirming(true)}>{demand.pushedAt ? "Update evidence in Linear" : "Share evidence to Linear"}</button>)}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </div>;
}

// The product organizes feedback on its own; the PM only sees whether it is up to date, and one banner
// when something needs setup — never per-record indexing states or retry buttons.
export function WorkspaceStatus({ snapshot, request, onRefresh, onNavigate }: { snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh; onNavigate?: Navigate }) {
  const { busy, error, run } = useAction(request, onRefresh);
  const issues = snapshot.processingIssues;
  return <div className="hm-status">
    <span className={`hm-status-dot ${snapshot.organizing.active ? "busy" : ""}`} aria-hidden="true" />
    <span>{snapshot.organizing.active ? "Organizing new feedback…" : "Up to date"}</span>
    {issues.count > 0 && <div className="hm-issue" role="status">
      <div>
        <b>{issues.count} {issues.count === 1 ? "item" : "items"} couldn’t be processed.</b>
        <span>{issues.message ? friendlyIssue(issues.message) : "Happy Morse will keep retrying automatically."}</span>
      </div>
      <button className="secondary-action" disabled={!!busy} onClick={() => run("retry", { action: "retry-failed-processing" })}>{busy ? "Retrying…" : "Retry now"}</button>
      {onNavigate && /configur|model|provider|api key/i.test(issues.message ?? "") && <span className="pm-muted">A workspace admin needs to finish setting up the AI service.</span>}
    </div>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </div>;
}

function friendlyIssue(message: string) {
  if (/not configured|assign a compatible model|provider|api key/i.test(message)) return "An AI model isn’t set up yet. Happy Morse retries automatically once it is.";
  if (/rate limit|timeout|temporar/i.test(message)) return "The AI provider was busy. Happy Morse retries automatically.";
  return "Happy Morse retries automatically.";
}

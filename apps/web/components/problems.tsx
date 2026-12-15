"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Badge as Pill, MultiSelectFilter, PageHeader as SectionHeader } from "@happymorse/design-system";
import type { ArtifactType, DeliveryStatusView, OpportunityView, WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { ArtifactModal } from "./artifact-editor";
import { SendToTools } from "./delivery";
import { ChallengePanel } from "./challenge-panel";
import {
  ImpactScore,
  LinkedWorkDemand,
  BackNavigation,
  WhyRanked,
  WorkspaceStatus,
  formatDate,
  formatMoney,
  plainLabel,
  type Navigate,
  type Refresh,
  type Request,
} from "./pm-workflow";
import { safeExternalUrl } from "@/lib/safe-url";

const decidedStatuses = ["accepted", "rejected", "deferred"];
const documentTypes: ArtifactType[] = ["Opportunity Brief", "PRD", "User Stories", "Acceptance Criteria", "Bug Report"];
const documentLabel = (type: ArtifactType) => type === "Opportunity Brief" ? "Problem brief" : type;
const severityRank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
type Choice = "accepted" | "deferred" | "rejected";

// Why this problem deserves attention now, in the PM's words.
function whyNow(opportunity: OpportunityView, snapshot: WorkspaceSnapshot) {
  const reasons: string[] = [];
  if (opportunity.status === "reconsider") {
    const decision = snapshot.decisions.find((item) => item.opportunityId === opportunity.id && item.needsReview);
    reasons.push(decision?.reviewReason ?? "The condition you set on an earlier decision has been met.");
  }
  if (opportunity.trend === "growing") reasons.push(`Growing: ${opportunity.impact.recentEvidence} reports in the last two weeks, ${opportunity.impact.previousEvidence} in the two weeks before.`);
  if (opportunity.trend === "new") reasons.push("New: first reported in the last two weeks.");
  if (opportunity.trend === "cooling") reasons.push(`Quiet: no new reports for ${opportunity.impact.daysSinceLastEvidence} days.`);
  if (opportunity.supportingFeedback.some((item) => item.severity === "critical" || item.urgency === "immediate")) reasons.push("At least one customer reported it as critical or urgent.");
  if (opportunity.planningGap) reasons.push(opportunity.planningGap);
  if (opportunity.linkedWork) reasons.push(`Related work exists: ${opportunity.linkedWork.identifier ? `${opportunity.linkedWork.identifier} ` : ""}${opportunity.linkedWork.title} (${opportunity.linkedWork.status}${opportunity.linkedWork.planningSummary ? ` · ${opportunity.linkedWork.planningSummary}` : ""}).`);
  return reasons;
}

const overallLabels: Record<DeliveryStatusView["overall"], string> = { not_started: "Not started", in_progress: "In progress", done: "Done", canceled: "Cancelled" };
const toolName = (provider: DeliveryStatusView["provider"]) => provider === "linear" ? "Linear" : "Jira";

// Where the work for a committed problem stands in Linear or Jira, kept current by sync and webhooks.
function DeliveryProgress({ delivery }: { delivery: DeliveryStatusView[] }) {
  if (delivery.length === 0) return null;
  return <section className="hm-section hm-delivery">
    <h3>Delivery</h3>
    {delivery.map((item) => {
      const children = item.tickets.total - (item.parent ? 1 : 0);
      const childDone = item.tickets.done - (item.parent?.stateType === "completed" ? 1 : 0);
      return <div key={item.provider} className={`hm-delivery-row hm-delivery-${item.overall}`}>
        <span className="hm-delivery-state">{overallLabels[item.overall]}</span>
        <div>
          <b>{safeExternalUrl(item.parent?.url) ? <a href={safeExternalUrl(item.parent?.url)!} target="_blank" rel="noreferrer">{item.parent?.key ?? item.parent?.title} ↗</a> : toolName(item.provider)}</b>
          <small>{toolName(item.provider)}{item.parent?.stateName ? ` · ${item.parent.stateName}` : ""}{children > 0 ? ` · ${childDone} of ${children} child ${children === 1 ? "ticket" : "tickets"} done` : ""}{item.tickets.canceled ? ` · ${item.tickets.canceled} cancelled` : ""}</small>
          {item.overall === "canceled" && <p className="pm-warning">The team stopped this work. Customers who reported it are still waiting — revisit the decision or talk to the team.</p>}
          {item.overall === "done" && <p className="pm-muted">Shipped. New reports about this problem will show up as “Still reported after shipping”.</p>}
        </div>
      </div>;
    })}
  </section>;
}

// One line per company, strongest first: biggest ARR, most severe, most recent.
function customerVoices(opportunity: OpportunityView) {
  const byCompany = new Map<string, OpportunityView["supportingFeedback"]>();
  for (const item of opportunity.supportingFeedback) {
    const key = item.company.trim().toLowerCase();
    byCompany.set(key, [...(byCompany.get(key) ?? []), item]);
  }
  return [...byCompany.values()].map((reports) => {
    const best = [...reports].sort((left, right) => (severityRank[right.severity ?? ""] ?? 0) - (severityRank[left.severity ?? ""] ?? 0) || right.occurredAt.localeCompare(left.occurredAt))[0]!;
    return { best, reports, arr: Math.max(...reports.map((item) => item.arr ?? 0)) };
  }).sort((left, right) => right.arr - left.arr
    || (severityRank[right.best.severity ?? ""] ?? 0) - (severityRank[left.best.severity ?? ""] ?? 0)
    || right.best.occurredAt.localeCompare(left.best.occurredAt));
}

function suggestedRevisit(opportunity: OpportunityView) {
  const enterprise = opportunity.supportingFeedback.filter((item) => item.segment?.toLowerCase().includes("enterprise"));
  const enterpriseCompanies = new Set(enterprise.map((item) => item.company.trim().toLowerCase())).size;
  if (enterpriseCompanies > 0) return { type: "enterprise_count" as const, threshold: enterpriseCompanies + 2, label: `when ${enterpriseCompanies + 2} enterprise customers have reported it (${enterpriseCompanies} today)` };
  const companies = opportunity.affectedAccounts.length;
  return { type: "customer_count" as const, threshold: companies + 3, label: `when ${companies + 3} companies have reported it (${companies} today)` };
}

// Rare fixes for a single report. Grouping mistakes are normally suggested in the Decision Inbox.
function ReportMenu({ opportunity, feedbackId, snapshot, request, onRefresh }: { opportunity: OpportunityView; feedbackId: string; snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh }) {
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const others = snapshot.opportunities.filter((item) => item.id !== opportunity.id && item.status !== "merged");
  async function run(body: unknown) {
    setBusy(true); setError("");
    try { await request(body); await onRefresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "That didn’t work"); }
    finally { setBusy(false); }
  }
  return <details className="hm-menu hm-report-menu" onKeyDown={closeOnEscape}>
    <summary aria-label="Manage this customer report" title="Move, separate, or remove this report">Manage report</summary>
    <div className="hm-menu-panel">
      <b>Something’s wrong with this report?</b>
      {others.length > 0 && <div className="pm-correction-row">
        <select value={target} onChange={(event) => setTarget(event.target.value)} aria-label="Move to another problem">
          <option value="">Move to another problem…</option>
          {others.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="button" className="secondary-action" disabled={busy || !target} onClick={() => run({ action: "move-feedback", feedbackIds: [feedbackId], fromOpportunityId: opportunity.id, to: { type: "opportunity", id: target } })}>Move</button>
      </div>}
      {opportunity.feedbackCount > 1 && <button type="button" className="secondary-action" disabled={busy} onClick={() => run({ action: "split-opportunity", opportunityId: opportunity.id, feedbackIds: [feedbackId] })}>It’s a separate problem</button>}
      <button type="button" className="secondary-action" disabled={busy} onClick={() => run({ action: "move-feedback", feedbackIds: [feedbackId], fromOpportunityId: opportunity.id, to: { type: "none" } })}>It doesn’t belong here</button>
      {error && <p className="workflow-error" role="alert">{error}</p>}
    </div>
  </details>;
}

// Escape closes an open "Something's wrong?" menu and returns focus to its toggle.
function closeOnEscape(event: React.KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.stopPropagation();
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
}

function ProblemMenu({ opportunity, snapshot, request, onRefresh, onNavigate }: { opportunity: OpportunityView; snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh; onNavigate: Navigate }) {
  const [confirming, setConfirming] = useState(false);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const others = snapshot.opportunities.filter((item) => item.id !== opportunity.id && item.status !== "merged");
  if (others.length === 0) return null;
  const targetTitle = others.find((item) => item.id === target)?.title;
  return <details className="hm-menu hm-menu-right" onKeyDown={closeOnEscape}>
    <summary>Merge with another problem</summary>
    <div className="hm-menu-panel">
      <b>This is the same problem as…</b>
      <div className="pm-correction-row">
        <select value={target} onChange={(event) => { setTarget(event.target.value); setConfirming(false); }} aria-label="Same problem as">
          <option value="">Choose a problem…</option>
          {others.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="button" className="secondary-action" disabled={busy || !target} onClick={async () => {
          // Combining can't be undone in one step, so it asks once.
          if (!confirming) { setConfirming(true); return; }
          setBusy(true); setError("");
          try {
            await request({ action: "merge-opportunities", targetOpportunityId: target, sourceOpportunityIds: [opportunity.id], reason: "Combined from the problem page." });
            await onRefresh(); onNavigate("Customer Problems", target);
          } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not combine"); }
          finally { setBusy(false); }
        }}>{busy ? "Combining…" : confirming ? "Yes, combine" : "Combine"}</button>
      </div>
      <p className="pm-muted">{confirming && targetTitle ? `This moves every report, linked work item, and document from “${opportunity.title}” into “${targetTitle}”. Past decisions stay in Decision History.` : "Reports, linked work, and documents move there. Past decisions stay in Decision History."}</p>
      {error && <p className="workflow-error" role="alert">{error}</p>}
    </div>
  </details>;
}

function DecisionPanel({ opportunity, choice, request, onRefresh, onCancel, onDecided }: { opportunity: OpportunityView; choice: Choice; request: Request; onRefresh: Refresh; onCancel: () => void; onDecided: (message: string) => void }) {
  const revisit = suggestedRevisit(opportunity);
  const [reason, setReason] = useState("");
  const [useRevisit, setUseRevisit] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  useEffect(() => { setReason(""); setError(""); setUseRevisit(true); }, [choice, opportunity.id]);
  const chips = choice === "deferred"
    ? ["Not a priority this quarter", "Need more evidence first", "Too costly for the impact right now"]
    : choice === "rejected" ? ["Not our product direction", "Too few customers affected", "Works as intended"] : [];
  async function submit() {
    setError("");
    if (choice !== "accepted" && !reason.trim()) { setError("Add a short reason — it’s saved to Decision History so the team knows why."); return; }
    if (choice === "accepted" && !challengeId) { setError("Read the challenge above and confirm you’ve weighed it before committing."); return; }
    try {
      setBusy("decide");
      await request({
        action: "decide", opportunityId: opportunity.id, decision: choice, rationale: reason.trim(), challengeId: choice === "accepted" ? challengeId : null,
        reconsideration: choice === "deferred" && useRevisit ? { type: revisit.type, threshold: revisit.threshold, date: null, condition: null } : { type: "none", threshold: null, date: null, condition: null },
      });
      let message = choice === "deferred"
        ? `Saved as Not now.${useRevisit ? ` It comes back ${revisit.label.replace(/ \(.*\)$/, "")}.` : ""}`
        : choice === "rejected" ? "Declined. The reason is saved to Decision History." : "Committed. A problem brief was drafted.";
      if (choice === "accepted") {
        setBusy("brief");
        try { await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: "Opportunity Brief" }); }
        catch { message = "Committed. The brief couldn’t be drafted — open this customer problem and use “Draft a document” to try again."; }
      }
      await onRefresh();
      onDecided(message);
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : "Could not save the decision");
    } finally { setBusy(""); }
  }
  return <div className="hm-decision-panel" role="group" aria-label={`${plainLabel(choice)} this problem`}>
    {choice === "accepted" ? <p>Commit records the decision with today’s evidence and drafts a problem brief with citations. You can then send it to Linear, Jira, or Notion.</p>
      : choice === "deferred" ? <p>Not now keeps the evidence and brings this back automatically when things change.</p>
        : <p>Decline records why, so the team doesn’t reopen it without new evidence.</p>}
    {choice === "accepted" && <ChallengePanel opportunity={opportunity} onChange={setChallengeId} />}
    {chips.length > 0 && <div className="hm-chips">{chips.map((chip) => <button type="button" key={chip} aria-pressed={reason === chip} className={reason === chip ? "active" : ""} onClick={() => setReason(chip)}>{chip}</button>)}</div>}
    <label className="hm-field-label" htmlFor={`reason-${opportunity.id}`}>{choice === "accepted" ? "Note for the team (optional)" : "Reason (required)"}</label>
    <textarea id={`reason-${opportunity.id}`} data-autofocus rows={2} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(error) && !reason.trim()} aria-describedby={error ? `reason-error-${opportunity.id}` : undefined} />
    {choice === "deferred" && <label className="hm-check"><input type="checkbox" checked={useRevisit} onChange={(event) => setUseRevisit(event.target.checked)} /> Bring it back {revisit.label}</label>}
    {error && <p id={`reason-error-${opportunity.id}`} className="workflow-error" role="alert">{error}</p>}
    <div className="hm-decision-panel-actions">
      <button type="button" className="secondary-action" disabled={!!busy} onClick={onCancel}>Cancel</button>
      <button type="button" className={choice === "accepted" ? "teal-action hm-accept-action" : choice === "rejected" ? "secondary-action hm-decline-action" : "secondary-action hm-defer-action"} disabled={!!busy || (choice === "accepted" && !challengeId)} onClick={submit}>{busy === "brief" ? "Drafting the brief…" : busy ? "Saving…" : choice === "accepted" ? "Commit and draft brief" : choice === "deferred" ? "Save as not now" : "Decline"}</button>
    </div>
  </div>;
}

function Documents({ opportunity, snapshot, request, onRefresh, onOpen }: { opportunity: OpportunityView; snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh; onOpen: (id: string) => void }) {
  const documents = snapshot.artifacts.filter((item) => item.opportunityId === opportunity.id);
  const [type, setType] = useState<ArtifactType>(documents.some((item) => item.type === "Opportunity Brief") ? "PRD" : "Opportunity Brief");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (opportunity.status !== "accepted" && documents.length === 0) return null;
  return <section className="hm-section">
    <h3>Documents</h3>
    {documents.length === 0 ? <p className="pm-muted">No documents yet.</p> : <ul className="hm-documents">{documents.map((item) => <li key={item.id}>
      <button type="button" onClick={() => onOpen(item.id)}><b>{item.title}</b><small>{documentLabel(item.type)} · v{item.currentVersion} · {item.status === "approved" ? "Approved" : "Draft"} · {formatDate(item.updatedAt)}</small></button>
    </li>)}</ul>}
    {opportunity.status === "accepted" && <div className="pm-correction-row">
      <select value={type} onChange={(event) => setType(event.target.value as ArtifactType)} aria-label="Document type">{documentTypes.map((item) => <option key={item} value={item}>{documentLabel(item)}</option>)}</select>
      <button type="button" className="secondary-action" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { const created = await request({ action: "generate-artifact", opportunityId: opportunity.id, artifactType: type }) as { artifactId?: string; id?: string }; await onRefresh(); const id = created.artifactId ?? created.id; if (id) onOpen(id); }
        catch (reason) { setError(reason instanceof Error ? reason.message : "Could not draft the document"); }
        finally { setBusy(false); }
      }}>{busy ? "Drafting…" : "Draft a document"}</button>
    </div>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>;
}

function ProblemBrief({ opportunity, snapshot, request, onRefresh, onNavigate }: { opportunity: OpportunityView; snapshot: WorkspaceSnapshot; request: Request; onRefresh: Refresh; onNavigate: Navigate }) {
  const [showAll, setShowAll] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [changing, setChanging] = useState(false);
  const [openDocument, setOpenDocument] = useState<string>();
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number>(undefined);
  const noticeId = useRef(0);
  const [visibleNoticeId, setVisibleNoticeId] = useState(0);
  function showNotice(message: string) {
    window.clearTimeout(noticeTimer.current);
    setNotice(message);
    setVisibleNoticeId(++noticeId.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 7_000);
  }
  useEffect(() => {
    setShowAll(false); setChoice(null); setChanging(false); setNotice("");
    window.clearTimeout(noticeTimer.current);
    return () => window.clearTimeout(noticeTimer.current);
  }, [opportunity.id]);
  const voices = useMemo(() => customerVoices(opportunity), [opportunity]);
  const visibleVoices = showAll ? voices : voices.slice(0, 3);
  const decided = decidedStatuses.includes(opportunity.status);
  const deciding = !decided || changing;
  const reasons = whyNow(opportunity, snapshot);
  const decision = opportunity.latestDecision;
  const artifact = snapshot.artifacts.find((item) => item.id === openDocument);
  return <article id="problem-brief" className="opportunity-detail hm-brief" aria-label={`Problem: ${opportunity.title}`}>
    <div className="opportunity-detail-head">
      <div><div className="pm-detail-pills"><ImpactScore score={opportunity.impactScore} trend={opportunity.trend} /><Pill tone={opportunity.status === "needs_review" || opportunity.status === "reconsider" ? "coral" : opportunity.status === "accepted" ? "progress" : "neutral"}>{plainLabel(opportunity.status)}</Pill></div><h2>{opportunity.title}</h2></div>
      <ProblemMenu opportunity={opportunity} snapshot={snapshot} request={request} onRefresh={onRefresh} onNavigate={onNavigate} />
    </div>
    <div className="opportunity-actions hm-decision-bar">
      {deciding && choice ? <DecisionPanel opportunity={opportunity} choice={choice} request={request} onRefresh={onRefresh} onCancel={() => { setChoice(null); setChanging(false); }} onDecided={(message) => { setChoice(null); setChanging(false); showNotice(message); }} />
        : deciding ? <>
          <button type="button" className="teal-action hm-accept-action" onClick={() => setChoice("accepted")}>Commit</button>
          <button type="button" className="secondary-action hm-defer-action" onClick={() => setChoice("deferred")}>Not now</button>
          <button type="button" className="secondary-action hm-decline-action" onClick={() => setChoice("rejected")}>Decline</button>
          {changing && <button type="button" className="pm-link" onClick={() => setChanging(false)}>Keep current decision</button>}
        </>
          : <button type="button" className="secondary-action" onClick={() => setChanging(true)}>Change decision</button>}
    </div>
    <div className="detail-scroll">
      <p key={visibleNoticeId} className="hm-toast hm-brief-notice" role="status" aria-live="polite" aria-atomic="true">{notice}</p>
      <section className="pm-headline"><p>{opportunity.headline}</p><p className="hm-problem-statement">{opportunity.problemStatement}</p></section>
      <DeliveryProgress delivery={opportunity.delivery} />
      {reasons.length > 0 && <section className="hm-section"><h3>Why now</h3><ul className="hm-bullets">{reasons.map((line) => <li key={line}>{line}</li>)}</ul><WhyRanked opportunity={opportunity} /></section>}
      <section className="hm-section">
        <h3>What customers said</h3>
        {visibleVoices.map(({ best, reports, arr }) => <div className="hm-voice" key={best.id}>
          <blockquote>“{best.feedbackText}”<small>{best.customerName} · {best.company}{best.segment ? ` · ${best.segment}` : ""}{arr ? ` · ${formatMoney(arr, opportunity.currency)} ARR` : ""}{reports.length > 1 ? ` · ${reports.length} reports` : ""}</small></blockquote>
          <ReportMenu opportunity={opportunity} feedbackId={best.id} snapshot={snapshot} request={request} onRefresh={onRefresh} />
        </div>)}
        {showAll && voices.flatMap(({ best, reports }) => reports.filter((item) => item.id !== best.id)).map((item) => <div className="hm-voice" key={item.id}>
          <blockquote>“{item.feedbackText}”<small>{item.customerName} · {item.company}</small></blockquote>
          <ReportMenu opportunity={opportunity} feedbackId={item.id} snapshot={snapshot} request={request} onRefresh={onRefresh} />
        </div>)}
        {opportunity.feedbackCount > visibleVoices.length && <button type="button" className="pm-link" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `See all ${opportunity.feedbackCount} reports`}</button>}
      </section>
      <LinkedWorkDemand opportunity={opportunity} snapshot={snapshot} request={request} onRefresh={onRefresh} />
      {decision && !deciding && <section className="hm-section hm-decided">
        <h3>Decision</h3>
        <p><b>{plainLabel(decision.decision)}</b> by {decision.decisionMakerName} on {formatDate(decision.createdAt)}{decision.rationale ? ` — ${decision.rationale}` : ""}</p>
        {decision.reconsiderationCondition && <p className="pm-muted">{decision.reconsiderationCondition}</p>}
      </section>}
      <Documents opportunity={opportunity} snapshot={snapshot} request={request} onRefresh={onRefresh} onOpen={setOpenDocument} />
      {opportunity.status === "accepted" && <SendToTools entity={{ entityType: "opportunity", entityId: opportunity.id }} description="Creates a parent ticket with child tickets from this problem and its documents, including the customer evidence. You review everything first." />}
    </div>
    {artifact && <ArtifactModal artifact={artifact} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onClose={() => setOpenDocument(undefined)} />}
  </article>;
}

export default function ProblemsScreen({ snapshot, selectedOpportunityId, request, onRefresh, onNavigate }: { snapshot: WorkspaceSnapshot; selectedOpportunityId?: string; request: Request; onRefresh: Refresh; onNavigate: Navigate }) {
  const [view, setView] = useState<"open" | "decided">("open");
  const [query, setQuery] = useState("");
  const [trendFilters, setTrendFilters] = useState<OpportunityView["trend"][]>([]);
  const open = snapshot.opportunities.filter((item) => !decidedStatuses.includes(item.status));
  const decided = snapshot.opportunities.filter((item) => decidedStatuses.includes(item.status));
  const list = view === "open" ? open : decided;
  useEffect(() => {
    if (!selectedOpportunityId) return;
    const target = snapshot.opportunities.find((item) => item.id === selectedOpportunityId);
    if (target) setView(decidedStatuses.includes(target.status) ? "decided" : "open");
  }, [selectedOpportunityId]);
  const selected = snapshot.opportunities.find((item) => item.id === selectedOpportunityId);
  const search = query.trim().toLocaleLowerCase();
  const trendOptions: Array<{ id: OpportunityView["trend"]; label: string }> = [
    { id: "new", label: "New" }, { id: "growing", label: "Growing" }, { id: "steady", label: "Steady" }, { id: "cooling", label: "Cooling" },
  ];
  const filtered = list.filter((item) => (trendFilters.length === 0 || trendFilters.includes(item.trend))
    && (!search || [item.title, item.headline, item.problemStatement, ...item.affectedAccounts].some((value) => value.toLocaleLowerCase().includes(search))));
  if (selected) return <div className="workspace-view record-workspace-view"><div className="record-page problem-record-page"><header className="record-page-header"><BackNavigation section="Customer Problems" onNavigate={onNavigate} /><span className="record-page-location">Problem detail</span></header><ProblemBrief opportunity={selected} snapshot={snapshot} request={request} onRefresh={onRefresh} onNavigate={onNavigate} /></div></div>;
  return <div className="workspace-view opportunities-view">
    <div data-walkthrough="problems-header"><SectionHeader title="Customer Problems" description="Customer problems ranked by impact: companies affected, ARR, severity, recency, and trend.">
      <WorkspaceStatus snapshot={snapshot} request={request} onRefresh={onRefresh} onNavigate={onNavigate} />
    </SectionHeader></div>
    <div className="pm-tabs" data-walkthrough="problems-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={view === "open"} className={view === "open" ? "active" : ""} onClick={() => setView("open")}>Open <span>{open.length}</span></button>
      <button type="button" role="tab" aria-selected={view === "decided"} className={view === "decided" ? "active" : ""} onClick={() => setView("decided")}>Decided <span>{decided.length}</span></button>
    </div>
    {snapshot.opportunities.length === 0 ? <div className="pm-empty"><b>No customer problems yet</b><p>Add feedback. Happy Morse groups related reports into problems on its own, and files anything your team already tracks under that work.</p></div>
      : list.length === 0 ? <div className="pm-empty"><b>{view === "open" ? "No open customer problems" : "Nothing decided yet"}</b><p>{view === "open" ? "Every customer problem has a decision." : "Decisions you make appear here."}</p></div>
        : <div className="problem-list-page">
          <div className="collection-toolbar" data-walkthrough="problems-filters" role="search" aria-label="Filter customer problems"><label className="collection-search"><span>Search problems</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Problem, customer, or outcome" /></label><MultiSelectFilter label="Trend" allLabel="All trends" options={trendOptions} selected={trendFilters} onChange={setTrendFilters} /><span className="collection-result-count" role="status">{filtered.length} {filtered.length === 1 ? "problem" : "problems"}</span></div>
          <section className="opportunity-list" data-walkthrough="problems-list">
            <div className="opportunity-list-head"><span>Problem</span><span>Impact</span><span>Customers</span><span>Status</span></div>
            {filtered.map((item) => <button type="button" key={item.id} className="opportunity-card" onClick={() => onNavigate("Customer Problems", item.id)} aria-label={`Open problem: ${item.title}`}>
              <div><h2>{item.title}</h2><p>{item.headline}</p>{item.delivery.map((delivery) => <span key={delivery.provider} className={`hm-delivery-chip hm-delivery-${delivery.overall}`}>{toolName(delivery.provider)}: {overallLabels[delivery.overall]}</span>)}</div>
              <ImpactScore score={item.impactScore} trend={item.trend} />
              <div className="evidence-count"><strong>{item.affectedAccounts.length}</strong><span>{item.affectedAccounts.length === 1 ? "company" : "companies"}</span><small>{item.totalArr ? `${formatMoney(item.totalArr, item.currency)} ARR` : `${item.feedbackCount} reports`}</small></div>
              <Pill tone={item.status === "reconsider" || item.status === "needs_review" ? "coral" : item.status === "accepted" ? "progress" : "neutral"}>{plainLabel(item.status)}</Pill>
            </button>)}
            {filtered.length === 0 && <div className="collection-empty"><b>No problems match these filters</b><p>Try a customer name, problem, requested outcome, or different trend.</p><button type="button" className="secondary-action" onClick={() => { setQuery(""); setTrendFilters([]); }}>Clear filters</button></div>}
          </section>
        </div>}
  </div>;
}

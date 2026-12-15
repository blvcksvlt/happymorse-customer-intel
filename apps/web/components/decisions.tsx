"use client";

import { useEffect, useRef, useState } from "react";
import type { DecisionCard, DecisionCardAction, DecisionCardCategory, DecisionCardRecommendation, WorkflowAction } from "@happymorse/product-intelligence/contracts";
import { WorkspaceStatus, formatDate, type Navigate, type Refresh, type Request } from "./pm-workflow";
import { useWorkspaceSnapshot } from "./use-workspace";
import { MorseLoader, MultiSelectFilter } from "@happymorse/design-system";

// The inbox renders the card model as the server builds it. It never decides what an action does, which
// action is recommended, what needs confirming, or what can be undone — those come from the card.

const kindTone: Record<DecisionCard["kind"], string> = {
  revisit: "purple",
  new_problem: "coral",
  growing: "gold",
  critical_report: "coral",
  shipped_work_demand: "blue",
  work_demand: "blue",
  possible_duplicate: "neutral",
  possible_misplaced: "neutral",
  confirm_match: "neutral",
  delivery_canceled: "coral",
};

// A PM only ever answers one of three questions, whatever the card is called underneath.
const categories: Array<{ id: DecisionCardCategory; label: string }> = [
  { id: "product_decision", label: "Product decisions" },
  { id: "evidence", label: "Where evidence belongs" },
  { id: "existing_work", label: "Work needing attention" },
];

// The card carries one state; this only names it. "none" means no judgement was made, so no chip shows.
const certaintyLabel: Record<Exclude<DecisionCardRecommendation, "none">, string> = {
  recommended: "Confident",
  neutral: "Not certain",
  uncertain: "Unsure",
};

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

type Toast = { message: string; undo?: { body: WorkflowAction; done: string }; tone?: "success" | "info" | "error" };

function CardAction({ action, primary, recommended, card, request, onRefresh, onNavigate, onDone }: {
  action: DecisionCardAction;
  primary?: boolean;
  recommended?: boolean;
  card: DecisionCard;
  request: Request;
  onRefresh: Refresh;
  onNavigate: Navigate;
  onDone: (toast: Toast) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = action.label;
  // Emphasis and danger are card decisions, never guessed from the label's wording.
  const className = action.tone === "danger" ? "danger-action" : action.placement === "dismiss" ? "hm-dismiss-action" : primary && recommended ? "teal-action" : "secondary-action";
  async function perform() {
    setError("");
    if (action.kind === "open_problem") return onNavigate("Customer Problems", action.opportunityId);
    if (action.kind === "open_work") return onNavigate("Product Backlog", action.contextItemId);
    if (action.kind === "open_feedback") return onNavigate("Customer Feedback", action.feedbackId);
    if (action.kind === "open_url") { window.open(action.url, "_blank", "noopener,noreferrer"); return; }
    if (action.kind === "copy") {
      let copied = false;
      setBusy(true);
      try {
        await navigator.clipboard.writeText(action.text);
        copied = true;
        if (action.after) {
          await request(action.after.body);
          onDone({ message: action.after.done, ...(action.after.undo ? { undo: action.after.undo } : {}) });
          await onRefresh();
        } else onDone({ message: "Summary copied — paste it wherever your team works." });
      } catch {
        setError(copied ? "Copied, but the inbox could not be updated. Try again." : `Couldn’t copy. Open “${card.explanation.title}” and select the text instead.`);
      } finally { setBusy(false); }
      return;
    }
    if (action.confirm && !confirming) { setConfirming(true); return; }
    setBusy(true);
    try {
      await request(action.body);
      onDone({ message: action.done, ...(action.undo ? { undo: action.undo } : {}) });
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That didn’t work. Try again.");
    } finally { setBusy(false); setConfirming(false); }
  }
  if (confirming && action.kind === "request") {
    return <div className="hm-confirm" role="group" aria-label={`Confirm ${label}`}>
      <span>{action.confirm}</span>
      {action.preview && <div className="hm-external-preview">
        <strong>{action.preview.title}</strong>
        <pre>{action.preview.body}</pre>
      </div>}
      <div className="hm-confirm-actions">
        <button type="button" className="secondary-action" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        <button type="button" className={action.tone === "danger" ? "danger-action" : "teal-action"} disabled={busy} onClick={perform} data-autofocus>{busy ? "Working…" : action.confirmLabel ?? `Yes, ${label.charAt(0).toLowerCase()}${label.slice(1)}`}</button>
      </div>
    </div>;
  }
  return <>
    <button type="button" className={className} disabled={busy} onClick={perform} aria-label={`${label}: ${card.subject}`}>
      {busy ? "Working…" : label}{action.kind === "open_url" ? " ↗" : primary ? " →" : ""}
      {primary && recommended && card.recommendation === "recommended" ? <span className="hm-recommended">Recommended</span> : null}
    </button>
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </>;
}

function DecisionCardView({ card, open, onToggle, request, onRefresh, onNavigate, onDone }: { card: DecisionCard; open: boolean; onToggle: () => void; request: Request; onRefresh: Refresh; onNavigate: Navigate; onDone: (toast: Toast) => void }) {
  const extraQuotes = card.quotes.slice(1);
  const hasExplanation = card.explanation.bullets.length > 0 || Boolean(card.explanation.detail) || extraQuotes.length > 0;
  const utilities = card.secondary.filter((action) => action.placement === "utility");
  const keep = card.secondary.find((action) => action.placement === "keep");
  const dismiss = card.secondary.find((action) => action.placement === "dismiss");
  // A source → action → destination preview earns its space only when the primary action changes
  // persisted state or sends data. Navigation-only actions already say where they open in the button.
  const showOutcome = card.primary.kind === "request";
  const panelId = `decision-review-${card.id}`;
  return <article className={`hm-card hm-card-${kindTone[card.kind]}${open ? " is-reviewing" : ""}`} data-walkthrough="decision-card">
    <div className="hm-card-preview">
      <div className="hm-card-meta"><span className={`hm-badge hm-badge-${kindTone[card.kind]}`}>{card.badge}</span><time>{formatDate(card.occurredAt)}</time></div>
      <h3>{card.question}</h3>
      <p className="hm-card-summary">{card.summary}</p>
      <button type="button" className={open ? "secondary-action" : "teal-action"} aria-expanded={open} aria-controls={panelId} onClick={onToggle}>{open ? "Close review" : "Review"}</button>
    </div>

    {open && <div className="hm-card-review" id={panelId}>
      <div className="hm-card-body">

      <div className={`hm-view hm-view-${card.recommendation}`}>
        <p className="hm-view-label">
          <span>Happy Morse’s view</span>
          {card.recommendation !== "none" && <span className="hm-view-confidence">{certaintyLabel[card.recommendation]}</span>}
        </p>
        <p className="hm-view-text">{card.view.text}</p>
      </div>

      {card.evidence.length > 0 && <dl className="hm-evidence" aria-label="Key evidence">
        {card.evidence.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
      </dl>}

      {card.quotes[0] && <blockquote>“{card.quotes[0].text}”<small>{card.quotes[0].who}</small></blockquote>}

      {hasExplanation && <details className="pm-why">
        <summary><span>{card.explanation.title}</span><small>Happy Morse’s reasoning</small></summary>
        <div className="pm-why-content">
          {card.explanation.bullets.length > 0 && <ul>{card.explanation.bullets.map((line) => <li key={line}>{line}</li>)}</ul>}
          {card.explanation.detail && <details className="hm-more-detail">
            <summary>More detail</summary>
            <p>{card.explanation.detail}</p>
          </details>}
          {extraQuotes.map((quote) => <blockquote key={quote.text}>“{quote.text}”<small>{quote.who}</small></blockquote>)}
        </div>
      </details>}

      {utilities.length > 0 && <div className="hm-review-utilities" aria-label="Supporting information">
        {utilities.map((action) => <CardAction key={action.label} action={action} card={card} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onDone={onDone} />)}
      </div>}

      {showOutcome && <div className="hm-outcome-flow" aria-label={card.consequence}>
        <span className="hm-outcome-node">{card.outcome.source}</span>
        <span className="hm-outcome-step" aria-hidden="true"><b>{card.outcome.verb}</b><i>→</i></span>
        <span className={`hm-outcome-node hm-outcome-${card.outcome.destinationKind ?? "decision"}`}>{card.outcome.destination}</span>
        {card.outcome.note && <small>{card.outcome.note}</small>}
      </div>}
      </div>

      <div className="hm-card-actions" data-walkthrough="decision-actions" aria-label="Decision actions">
        <div className="hm-decision-buttons">
          {keep && <CardAction action={keep} card={card} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onDone={onDone} />}
          <CardAction action={card.primary} primary recommended={card.primaryRecommended} card={card} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onDone={onDone} />
          {dismiss && <CardAction action={dismiss} card={card} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onDone={onDone} />}
        </div>
      </div>
    </div>}
  </article>;
}

function DoneState({ open, onNavigate }: { open: number; onNavigate: Navigate }) {
  return <div className="hm-done" data-walkthrough="decision-content">
    <span aria-hidden="true">✓</span>
    <b>You’re done for now</b>
    <p>Nothing needs a decision. Happy Morse files what it is sure about on its own, and asks you here when it is not.</p>
    {open > 0 && <button className="secondary-action" onClick={() => onNavigate("Customer Problems")}>Browse {open} smaller {open === 1 ? "problem" : "problems"} →</button>}
  </div>;
}

export default function DecisionsScreen({ workspace, onNavigate }: { workspace: string; onNavigate: Navigate }) {
  const { snapshot, error, load, request } = useWorkspaceSnapshot();
  const [toast, setToast] = useState<Toast | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [query, setQuery] = useState("");
  const [categoryFilters, setCategoryFilters] = useState<DecisionCardCategory[]>([]);
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const timer = useRef<number>(undefined);
  const toastId = useRef(0);
  const [visibleToastId, setVisibleToastId] = useState(0);
  const showToast = (next: Toast) => {
    setToast(next);
    setVisibleToastId(++toastId.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 7_000);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function undo(step: { body: WorkflowAction; done: string }) {
    setUndoing(true);
    showToast({ message: "Undoing…", tone: "info" });
    try { await request(step.body); await load(); showToast({ message: step.done }); }
    catch (reason) { showToast({ message: reason instanceof Error ? reason.message : "That couldn’t be undone. Try again.", tone: "error" }); }
    finally { setUndoing(false); }
  }
  const cards = snapshot?.decisionCards ?? [];
  const categoryOptions = categories.filter((category) => cards.some((card) => card.category === category.id));
  const search = query.trim().toLocaleLowerCase();
  const filteredCards = cards.filter((card) => (categoryFilters.length === 0 || categoryFilters.includes(card.category))
    && (!search || [card.question, card.subject, card.summary, card.badge, card.view.text, ...card.explanation.bullets, ...card.quotes.flatMap((quote) => [quote.text, quote.who])]
      .some((value) => value.toLocaleLowerCase().includes(search))));
  return <div className="workspace-view hm-decisions">
    <header className="hm-decisions-head" data-walkthrough="decision-header">
      <div>
        <p className="home-kicker">Decision Inbox · {workspace}</p>
        <h1>{greeting()}.</h1>
        <p>{!snapshot ? "Loading your decisions…" : cards.length === 0 ? "Nothing needs you right now." : `${cards.length} ${cards.length === 1 ? "question needs" : "questions need"} your judgement, most important first.`}</p>
      </div>
      {snapshot && <WorkspaceStatus snapshot={snapshot} request={request} onRefresh={load} onNavigate={onNavigate} />}
    </header>
    <div key={visibleToastId} className={`hm-toast hm-notification-${toast?.tone ?? "success"}`} role="status" aria-live="polite" aria-atomic="true">{toast && <>{toast.message}{toast.undo && <button type="button" className="pm-link" disabled={undoing} onClick={() => undo(toast.undo!)}>Undo</button>}</>}</div>
    {error ? <div className="workflow-error" role="alert">{error} <button type="button" className="pm-link" disabled={retrying} onClick={async () => { setRetrying(true); await load().catch(() => undefined); setRetrying(false); }}>{retrying ? "Trying…" : "Try again"}</button></div>
      : !snapshot ? <div className="workflow-loading"><MorseLoader label="Loading your decisions…" /></div>
        : cards.length === 0 ? <DoneState open={snapshot.opportunities.filter((item) => ["emerging", "needs_review"].includes(item.status)).length} onNavigate={onNavigate} />
          : <><div className="collection-toolbar" data-walkthrough="decision-filters" role="search" aria-label="Filter Decision Inbox"><label className="collection-search"><span>Search decisions</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Problem, customer, or work item" /></label><MultiSelectFilter label="Kind of question" allLabel="All questions" options={categoryOptions} selected={categoryFilters} onChange={setCategoryFilters} /><span className="collection-result-count" role="status">{filteredCards.length} of {cards.length}</span></div>
          <div className="hm-card-list" data-walkthrough="decision-content">{filteredCards.map((card) => <DecisionCardView key={card.id} card={card} open={openCardId === card.id} onToggle={() => setOpenCardId((current) => current === card.id ? null : card.id)} request={request} onRefresh={load} onNavigate={onNavigate} onDone={showToast} />)}{filteredCards.length === 0 && <div className="collection-empty"><b>No questions match these filters</b><p>Change the search or the kind of question to see more.</p><button type="button" className="secondary-action" onClick={() => { setQuery(""); setCategoryFilters([]); }}>Clear filters</button></div>}</div></>}
  </div>;
}

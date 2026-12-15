"use client";

import { useEffect, useRef, useState } from "react";
import Papa from "papaparse";
import { BackNavigation, WorkspaceStatus, attachTargetsFor, formatMoney, plainLabel, type Navigate } from "./pm-workflow";
import ProblemsScreen from "./problems";
import { useDialog } from "./use-dialog";
import { useWorkspaceSnapshot } from "./use-workspace";
import { Badge as Pill, MorseLoader, MultiSelectFilter, PageHeader as SectionHeader } from "@happymorse/design-system";
import type { FeedbackInput, WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { safeExternalUrl } from "@/lib/safe-url";

type ProductSection = "Customer Feedback" | "Customer Problems" | "Decision History";
type FeedbackNotice = { id: number; message: string; undoIds?: string[]; tone?: "success" | "info" | "error" };

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

function label(value: string) {
  return plainLabel(value);
}

function boardLabel(source: string) {
  const normalized = source.trim().toLocaleLowerCase();
  if (normalized.includes("jira")) return "Jira";
  if (normalized.includes("linear")) return "Linear";
  if (normalized.includes("azure")) return "Azure DevOps";
  if (normalized.includes("github")) return "GitHub";
  if (normalized.includes("trello")) return "Trello";
  return label(source || "Product board");
}

function FeedbackDestination({ feedback, onNavigate, compact = false }: {
  feedback: WorkspaceSnapshot["feedback"][number];
  onNavigate: Navigate;
  compact?: boolean;
}) {
  const processing = ["pending", "processing", "needs_review"].includes(feedback.analysisStatus);
  const destination = feedback.opportunity
    ? feedback.opportunity.inboxState ? "In Decision Inbox" : "In Customer Problems"
    : feedback.matchedContext.length > 0 ? "In Product Backlog"
    : processing ? "Processing"
      : feedback.analysis?.productRelevant === false ? "Not product relevant"
        : "Not organized yet";
  const destinationTone = feedback.opportunity || feedback.matchedContext.length > 0 ? "placed" : processing ? "processing" : "unplaced";
  const linkedWork = feedback.matchedContext.slice(0, compact ? 1 : 3);

  return <div className={`feedback-destination ${compact ? "compact" : ""}`} aria-label="Feedback destination and possible matches">
    <div className="feedback-destination-status">
      <span className={`feedback-destination-indicator ${destinationTone}`} aria-hidden="true" />
      <span>{destination}</span>
      {feedback.opportunity && <button type="button" className="feedback-destination-link" onClick={() => onNavigate(feedback.opportunity!.inboxState ? "Decision Inbox" : "Customer Problems", feedback.opportunity!.id)}>{feedback.opportunity.title}</button>}
    </div>
    {linkedWork.map((match) => {
      const ticket = match.identifier ?? match.title;
      return <div className="feedback-work-link" key={match.id}>
        <span>Linked work</span>
        {match.url
          ? <a href={safeExternalUrl(match.url) ?? undefined} target="_blank" rel="noreferrer" aria-label={`Open ${ticket} in ${boardLabel(match.source)} (new tab)`}>{boardLabel(match.source)} · {ticket}<span aria-hidden="true"> ↗</span></a>
          : <button type="button" onClick={() => onNavigate("Product Backlog", match.id)}>{boardLabel(match.source)} · {ticket}</button>}
      </div>;
    })}
    {!compact && feedback.matchedContext.length > linkedWork.length && <span className="feedback-more-matches">+{feedback.matchedContext.length - linkedWork.length} more</span>}
  </div>;
}

function EmptyState({ title, copy, action }: { title: string; copy: string; action?: React.ReactNode }) {
  return <div className="workflow-empty"><span>✦</span><h2>{title}</h2><p>{copy}</p>{action}</div>;
}

function Modal({ title, description, onClose, busy, children }: { title: string; description: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  const dialog = useDialog<HTMLElement>(onClose, { busy });
  return (
    <div className="workflow-modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section ref={dialog} tabIndex={-1} className="workflow-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header><div><h2>{title}</h2><p>{description}</p></div><button type="button" onClick={onClose} disabled={busy} aria-label="Close">×</button></header>
        {children}
      </section>
    </div>
  );
}

// Headers are matched against exact synonyms so a column such as "source" is never mistaken for
// "External source ID"; each header is used for at most one field.
const columnSynonyms: Record<keyof FeedbackInput, string[]> = {
  feedbackText: ["feedbacktext", "feedback", "text", "comment", "comments", "message", "body", "verbatim", "content"],
  customerName: ["customername", "customer", "name", "contact", "contactname", "user", "username", "requester"],
  company: ["company", "companyname", "account", "accountname", "organization", "organisation", "org"],
  source: ["source", "channel", "feedbacksource"],
  date: ["date", "occurredat", "createdat", "created", "timestamp", "submittedat", "feedbackdate"],
  customerValue: ["customervalue", "value", "customertier", "tier"],
  arr: ["arr", "annualrevenue", "revenue", "arrusd", "contractvalue", "acv"],
  segment: ["segment", "customersegment", "accounttype", "size"],
  plan: ["plan", "pricingplan", "subscription", "subscriptionplan"],
  notes: ["notes", "note", "internalnotes", "internalnote"],
  externalSourceId: ["externalsourceid", "externalid", "sourceid", "ticketid", "conversationid", "feedbackid", "recordid", "id"],
};

// Values that repeat inside the file cannot identify individual feedback records.
function duplicateColumnValues(headers: string[], rows: string[][], header: string | undefined) {
  const index = header ? headers.indexOf(header) : -1;
  if (index < 0) return [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const value = String(row[index] ?? "").trim();
    if (!value) continue;
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

function guessColumnMapping(headers: string[], rows: string[][]) {
  const normalized = headers.map((header) => ({ header, key: header.toLowerCase().replace(/[^a-z0-9]/g, "") }));
  const used = new Set<string>();
  const guesses: Record<string, string> = {};
  for (const [field, synonyms] of Object.entries(columnSynonyms)) {
    const match = synonyms.map((synonym) => normalized.find((item) => item.key === synonym && !used.has(item.header))).find(Boolean);
    if (!match) continue;
    // Only auto-map an ID column whose values are unique in this file.
    if (field === "externalSourceId" && duplicateColumnValues(headers, rows, match.header).length > 0) continue;
    guesses[field] = match.header; used.add(match.header);
  }
  return guesses;
}

function FeedbackIntake({ onClose, onComplete, request, onNavigate, initialMode = "manual" }: {
  onClose: () => void;
  onComplete: () => Promise<void>;
  request: (body: unknown) => Promise<unknown>;
  onNavigate: Navigate;
  initialMode?: "manual" | "csv" | "conversation";
}) {
  const [mode, setMode] = useState<"manual" | "csv" | "conversation" | "sources">(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [connectedSources, setConnectedSources] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    Promise.allSettled(["intercom", "slack", "notion"].map(async (source) => {
      const response = await fetch(`/api/integrations/${source}`, { cache: "no-store" });
      if (!response.ok) return null;
      const payload = await response.json() as { connected?: boolean };
      return payload.connected ? source : null;
    })).then((results) => {
      if (active) setConnectedSources(results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []));
    });
    return () => { active = false; };
  }, []);

  const fields = [
    ["feedbackText", "Feedback text", true],
    ["customerName", "Customer name", true],
    ["company", "Company/account", true],
    ["source", "Source", true],
    ["date", "Date", true],
    ["customerValue", "ARR/customer value", false],
    ["notes", "Notes", false],
    ["externalSourceId", "External source ID", false],
    ["arr", "ARR (number)", false],
    ["segment", "Segment", false],
    ["plan", "Plan", false],
  ] as const;

  async function submitConversation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) || "");
    try {
      await request({ action: "add-conversation", input: {
        title: value("title"), transcript: value("transcript"), customerName: value("customerName"), company: value("company"),
        date: value("date"), arr: value("arr"), segment: value("segment"), plan: value("plan"),
      } });
      await onComplete();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the conversation");
    } finally { setBusy(false); }
  }

  async function submitManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    const input = Object.fromEntries(fields.map(([key]) => [key, String(data.get(key) || "")])) as FeedbackInput;
    try {
      await request({ action: "add-feedback", input });
      await onComplete();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add feedback");
    } finally { setBusy(false); }
  }

  function readCsv(file?: File) {
    if (!file) return;
    setError(""); setFileName(file.name);
    Papa.parse<string[]>(file, {
      skipEmptyLines: "greedy",
      complete(result) {
        const parsed = result.data;
        if (parsed.length < 2) { setError("The CSV needs a header row and at least one feedback row."); return; }
        const nextHeaders = parsed[0].map((header) => header.trim());
        setHeaders(nextHeaders);
        setRows(parsed.slice(1));
        setMapping(guessColumnMapping(nextHeaders, parsed.slice(1)));
      },
      error(reason) { setError(reason.message); },
    });
  }

  const duplicateIds = duplicateColumnValues(headers, rows, mapping.externalSourceId);

  async function importCsv() {
    const missing = fields.filter(([, , required]) => required).filter(([key]) => !mapping[key]);
    if (duplicateIds.length) { setError(`“${mapping.externalSourceId}” is not a unique ID column. Choose a column with a different value on every row, or set External source ID to “Do not import”.`); return; }
    if (missing.length) { setError(`Map ${missing.map(([, fieldLabel]) => fieldLabel).join(", ")} before importing.`); return; }
    setBusy(true); setError("");
    const inputs = rows.map((row) => Object.fromEntries(fields.map(([key]) => {
      const header = mapping[key];
      const index = headers.indexOf(header);
      return [key, index >= 0 ? String(row[index] || "").trim() : ""];
    })) as FeedbackInput);
    try {
      const response = await request({ action: "import-feedback", inputs }) as { results: Array<{ index: number; status: string; error?: string; rejected?: boolean }> };
      const rejected = response.results.filter((result) => result.rejected);
      const failed = response.results.filter((result) => !result.rejected && result.status === "failed");
      await onComplete();
      if (rejected.length || failed.length) {
        const details = rejected.slice(0, 3).map((result) => `Row ${result.index + 2}: ${result.error}`).join(" ");
        setError([
          `${response.results.length - rejected.length} of ${response.results.length} rows imported.`,
          rejected.length ? `${rejected.length} rejected. ${details}` : "",
          failed.length ? `${failed.length} saved but could not be queued for analysis.` : "",
        ].filter(Boolean).join(" "));
      } else onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not import the CSV");
    } finally { setBusy(false); }
  }

  return (
    <Modal title="Add customer feedback" description="Add one report, import a CSV, or paste a conversation — each is analyzed the same way." onClose={onClose} busy={busy}>
      <div className="intake-tabs"><button className={mode === "manual" ? "active" : ""} onClick={() => setMode("manual")}>Manual entry</button><button className={mode === "csv" ? "active" : ""} onClick={() => setMode("csv")}>CSV upload</button><button className={mode === "conversation" ? "active" : ""} onClick={() => setMode("conversation")}>Conversation or call</button><button className={mode === "sources" ? "active" : ""} onClick={() => setMode("sources")}>Connected sources</button></div>
      {mode === "sources" ? (
        <div className="feedback-source-import">
          <div><h3>Import from a connected source</h3><p>Open a connected feedback tool to sync or choose the customer evidence you want to import.</p></div>
          <div>{(["intercom", "slack", "notion"] as const).map((source) => <button type="button" key={source} onClick={() => { onClose(); onNavigate("Integrations", source); }}><span><b>{source[0].toUpperCase() + source.slice(1)}</b><small>{source === "intercom" ? "Import closed conversations" : source === "slack" ? "Import messages from selected channels" : "Choose interview notes or call pages"}</small></span><Pill tone={connectedSources.includes(source) ? "progress" : "neutral"}>{connectedSources.includes(source) ? "Connected" : "Connect"}</Pill><i aria-hidden="true">→</i></button>)}</div>
        </div>
      ) : mode === "conversation" ? (
        <form className="workflow-form" onSubmit={submitConversation}>
          <p className="full pm-muted">Paste a support conversation, call transcript, or meeting notes. Happy Morse splits it into one feedback item per problem the customer raised, each linked back to this conversation.</p>
          <label className="full">Title<input name="title" placeholder="Optional — e.g. QBR call with Acme" /></label>
          <label className="full">Conversation or transcript<textarea name="transcript" rows={9} required minLength={20} placeholder="Customer: …&#10;Team: …" /></label>
          <label>Customer name<input name="customerName" required /></label>
          <label>Company/account<input name="company" required /></label>
          <label>Date<input name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label>
          <label>ARR<input name="arr" inputMode="decimal" placeholder="Optional" /></label>
          <label>Segment<input name="segment" list="segment-options" placeholder="Optional" /></label>
          <label>Plan<input name="plan" placeholder="Optional" /></label>
          {error && <p className="workflow-error full" role="alert">{error}</p>}
          <footer className="full"><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="submit" className="teal-action" disabled={busy}>{busy ? "Splitting conversation…" : "Split and analyze"}</button></footer>
        </form>
      ) : mode === "manual" ? (
        <form className="workflow-form" onSubmit={submitManual}>
          <label className="full">Feedback text<textarea name="feedbackText" rows={5} required placeholder="Paste the customer’s feedback in their own words." /></label>
          <label>Customer name<input name="customerName" required /></label>
          <label>Company/account<input name="company" required /></label>
          <label>Source<input name="source" required placeholder="Call, email, survey…" /></label>
          <label>Date<input name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label>
          <label>ARR<input name="arr" inputMode="decimal" placeholder="Optional — e.g. 120000 or $120k" /></label>
          <label>Segment<input name="segment" list="segment-options" placeholder="Optional — e.g. Enterprise" /><datalist id="segment-options"><option value="Enterprise" /><option value="Mid-market" /><option value="SMB" /><option value="Startup" /></datalist></label>
          <label>Plan<input name="plan" placeholder="Optional" /></label>
          <label>Customer value (free text)<input name="customerValue" placeholder="Optional — e.g. Strategic account" /></label>
          <label className="full">Notes<textarea name="notes" rows={3} placeholder="Optional internal context; analysis keeps this separate from customer words." /></label>
          {error && <p className="workflow-error full" role="alert">{error}</p>}
          <footer className="full"><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="submit" className="teal-action" disabled={busy}>{busy ? "Analyzing feedback…" : "Add and analyze"}</button></footer>
        </form>
      ) : (
        <div className="csv-intake">
          <label className="csv-drop"><input type="file" accept=".csv,text/csv" onChange={(event) => readCsv(event.target.files?.[0])} /><span>↑</span><b>{fileName || "Choose a CSV file"}</b><small>The first row must contain column names.</small></label>
          {headers.length > 0 && <><div className="mapping-intro"><b>Map your columns</b><span>{rows.length} rows found</span></div><div className="column-mapping">{fields.map(([key, fieldLabel, required]) => <label key={key}><span>{fieldLabel}{required && " *"}</span><select value={mapping[key] || ""} onChange={(event) => setMapping((current) => ({ ...current, [key]: event.target.value }))}><option value="">Do not import</option>{headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></label>)}</div>{duplicateIds.length > 0 && <p className="workflow-error" role="alert">External source ID is mapped to “{mapping.externalSourceId}”, but values repeat ({duplicateIds.slice(0, 3).join(", ")}). Each row needs a unique ID, or set External source ID to “Do not import”.</p>}</>}
          {error && <p className="workflow-error" role="alert">{error}</p>}
          <footer><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="teal-action" disabled={busy || rows.length === 0} onClick={importCsv}>{busy ? `Analyzing ${rows.length} rows…` : `Import ${rows.length || ""} feedback items`}</button></footer>
        </div>
      )}
    </Modal>
  );
}

// Where a report lives. Fixing it is a rare escape hatch, tucked behind "Something's wrong?".
function FeedbackPlacement({ feedback, snapshot, request, onRefresh, onNavigate }: { feedback: WorkspaceSnapshot["feedback"][number]; snapshot: WorkspaceSnapshot; request: (body: unknown) => Promise<unknown>; onRefresh: () => Promise<void>; onNavigate: Navigate }) {
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setTarget(""); setError(""); }, [feedback.id]);
  const targets = attachTargetsFor(snapshot).filter((item) => item.id !== feedback.opportunity?.id);
  async function move(to: unknown) {
    setBusy(true); setError("");
    try {
      await request({ action: "move-feedback", feedbackIds: [feedback.id], fromOpportunityId: feedback.opportunity?.id ?? null, to });
      await onRefresh(); setTarget("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not move this report"); }
    finally { setBusy(false); }
  }
  if (!feedback.analysis?.productRelevant || feedback.analysisStatus !== "completed") return null;
  const placed = Boolean(feedback.opportunity) || feedback.matchedContext.length > 0;
  return <section className="analysis-card pm-placement">
    <h3>Where this report lives</h3>
    <FeedbackDestination feedback={feedback} onNavigate={onNavigate} />
    <p>{feedback.opportunity ? <>Part of the problem <button className="pm-link" onClick={() => onNavigate(feedback.opportunity!.inboxState ? "Decision Inbox" : "Customer Problems", feedback.opportunity!.id)}>{feedback.opportunity.title}</button></>
      : feedback.matchedContext.length ? <>Filed in Product Backlog: {feedback.matchedContext.map((item, index) => <span key={item.id}>{index > 0 && ", "}<button className="pm-link" onClick={() => onNavigate("Product Backlog", item.id)}>{item.title}</button></span>)}</>
        : "Not part of a problem yet. Happy Morse groups it once another customer reports something similar."}</p>
    {feedback.relevantMemory[0] && <p className="pm-muted">Earlier decision: {plainLabel(feedback.relevantMemory[0].decision)} — {feedback.relevantMemory[0].rationale}</p>}
    <details className="hm-menu-inline">
      <summary>Change where this report is filed</summary>
      <div className="pm-correction-row">
        <select value={target} onChange={(event) => setTarget(event.target.value)} aria-label="Move this report">
          <option value="">Move to…</option>
          {targets.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
        <button className="secondary-action" disabled={busy || !target} onClick={() => { const found = targets.find((item) => item.key === target); if (found) void move(found.type === "opportunity" ? { type: "opportunity", id: found.id } : { type: "work", id: found.id }); }}>Move</button>
        {!feedback.opportunity && <button className="secondary-action" disabled={busy} onClick={() => move({ type: "new_opportunity" })}>{busy ? "Working…" : "Track as its own problem"}</button>}
        {placed && <button className="secondary-action" disabled={busy} onClick={() => move({ type: "none" })}>It doesn’t belong there</button>}
      </div>
    </details>
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>;
}

function DeleteFeedbackButton({ customer, onDelete }: { customer: string; onDelete: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) cancel.current?.focus(); }, [confirming]);
  function close() { setConfirming(false); setError(""); requestAnimationFrame(() => trigger.current?.focus()); }
  return <div className="feedback-delete-controls" onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); close(); } }}>
    {confirming ? <div role="group" aria-label={`Delete feedback from ${customer}`}>
      <p><b>Delete this feedback?</b> It will be removed from active feedback and evidence. Past decisions and saved artifacts will remain.</p>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <div><button type="button" ref={cancel} disabled={busy} onClick={close}>Cancel</button><button type="button" className="feedback-delete-action" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await onDelete(); } catch (reason) { setError(reason instanceof Error && /still being analyzed|unavailable in your workspace/.test(reason.message) ? reason.message : "Could not delete feedback. Please try again, or refresh and sign in if your session expired."); setBusy(false); }
      }}>{busy ? "Deleting…" : "Delete feedback"}</button></div>
    </div> : <button type="button" ref={trigger} className="feedback-delete-action" aria-label={`Delete feedback from ${customer}`} onClick={() => setConfirming(true)}>Delete</button>}
  </div>;
}

function StopFeedbackProcessingButton({ customer, onStop }: { customer: string; onStop: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div className="feedback-delete-controls feedback-stop-controls">
    {error && <p className="workflow-error" role="alert">{error}</p>}
    <button type="button" className="feedback-stop-action" disabled={busy} aria-label={`Stop processing feedback from ${customer}`} onClick={async () => {
      setBusy(true); setError("");
      try { await onStop(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not stop feedback processing."); setBusy(false); }
    }}>{busy ? "Stopping…" : "Stop processing"}</button>
  </div>;
}

function BulkDeleteFeedbackModal({ count, busy, error, onClose, onConfirm }: {
  count: number;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { confirmButton.current?.focus(); }, []);
  return <Modal
    title={`Delete ${count} feedback ${count === 1 ? "item" : "items"}?`}
    description="This removes the selected feedback from active evidence."
    onClose={onClose}
    busy={busy}
  >
    <div className="bulk-delete-confirmation">
      <p>Past decisions and saved artifacts will remain. You can undo this for seven seconds after deleting.</p>
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" ref={confirmButton} className="bulk-delete-confirm" disabled={busy} onClick={onConfirm}>
          {busy ? `Deleting ${count}…` : `Delete ${count} ${count === 1 ? "item" : "items"}`}
        </button>
      </footer>
    </div>
  </Modal>;
}

function FeedbackDetail({ feedback, snapshot, request, onRefresh, onNavigate, onDelete, onStop }: {
  feedback: WorkspaceSnapshot["feedback"][number];
  snapshot: WorkspaceSnapshot;
  request: (body: unknown) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNavigate: Navigate;
  onDelete: () => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try { await request({ action: "reanalyze-feedback", feedbackId: feedback.id }); await onRefresh(); }
    finally { setRetrying(false); }
  };
  const processing = ["pending", "processing", "needs_review"].includes(feedback.analysisStatus);
  return <div className="record-page feedback-record-page">
    <header className="record-page-header">
      <BackNavigation section="Customer Feedback" onNavigate={onNavigate} />
      <div className="record-page-actions">{processing
        ? <StopFeedbackProcessingButton customer={feedback.customerName} onStop={onStop} />
        : <DeleteFeedbackButton customer={feedback.customerName} onDelete={onDelete} />}</div>
    </header>
    <main className="record-page-content">
      <div className="detail-topline"><div><span className="customer-avatar large">{initials(feedback.customerName)}</span><div><p className="record-eyebrow">Customer feedback</p><h1>Feedback from {feedback.customerName}</h1><p>{feedback.company}{feedback.customerValue ? ` · ${feedback.customerValue}` : ""}</p></div></div></div>
      <section className="customer-context feedback-customer-strip" aria-label="Customer context"><h2>Customer context</h2><div><span>Company<b>{feedback.company}</b></span><span>ARR<b>{feedback.account?.arr ? formatMoney(feedback.account.arr, feedback.account.currency) : feedback.customerValue || "Not provided"}</b></span>{feedback.account?.segment && <span>Segment<b>{feedback.account.segment}</b></span>}<span>Source<b>{feedback.source}</b></span></div></section>
      <div className="record-page-grid">
        <div className="record-page-primary">
          <section className="detail-block conversation-block"><h2>Customer report</h2><p>{feedback.feedbackText}</p>{feedback.notes && <p className="internal-note"><b>Internal note:</b> {feedback.notes}</p>}<small>{feedback.source} · {formatDate(feedback.occurredAt)} · Added via {feedback.intakeMethod}</small></section>
          {feedback.analysis ? <section className="analysis-card"><div className="analysis-title"><span>✦</span><h2>Happy Morse analysis</h2><Pill tone={feedback.analysis.productRelevant ? "progress" : "neutral"}>{feedback.analysis.productRelevant ? "Product relevant" : "Not product relevant"}</Pill></div><p>{feedback.analysis.pmExplanation}</p><div className="analysis-grid"><span>Type<b>{label(feedback.analysis.feedbackType)}</b></span><span>Sentiment<b>{label(feedback.analysis.sentiment)}</b></span><span>Severity<b>{label(feedback.analysis.severity)}</b></span><span>Urgency<b>{label(feedback.analysis.urgency)}</b></span><span>Product area<b>{feedback.analysis.productArea}</b></span></div><div><span>Underlying problem</span><b>{feedback.analysis.underlyingProblem}</b></div><div><span>Requested outcome</span><b>{feedback.analysis.requestedOutcome}</b></div></section>
            : <section className="analysis-card"><h2>{feedback.analysisStatus === "failed" ? "Analysis needs attention" : feedback.analysisStatus === "cancelled" ? "Analysis stopped" : "Analysis in progress"}</h2><p>{feedback.analysisError || (feedback.analysisStatus === "cancelled" ? "This feedback is no longer being processed. Restart analysis whenever you are ready." : "Happy Morse is interpreting the customer problem.")}</p>{["failed", "cancelled"].includes(feedback.analysisStatus) && <button className="secondary-action analysis-retry" disabled={retrying} onClick={retry}>{retrying ? "Analyzing…" : feedback.analysisStatus === "cancelled" ? "Restart analysis" : "Retry analysis"}</button>}</section>}
          {feedback.analysis && ["failed", "cancelled"].includes(feedback.analysisStatus) && <section className="analysis-card"><h2>{feedback.analysisStatus === "cancelled" ? "Processing stopped" : "Processing needs attention"}</h2><p>{feedback.analysisError || (feedback.analysisStatus === "cancelled" ? "The saved analysis is kept, but matching and problem updates are stopped." : "The saved analysis is kept. Retry to continue from the step that failed.")}</p><button className="secondary-action analysis-retry" disabled={retrying} onClick={retry}>{retrying ? "Resuming…" : feedback.analysisStatus === "cancelled" ? "Restart processing" : "Retry processing"}</button></section>}
        </div>
        <aside className="record-page-secondary">
          <FeedbackPlacement feedback={feedback} snapshot={snapshot} request={request} onRefresh={onRefresh} onNavigate={onNavigate} />
        </aside>
      </div>
    </main>
  </div>;
}

function FeedbackScreen({ snapshot: sourceSnapshot, selectedFeedbackId, onRefresh, request, onNavigate }: { snapshot: WorkspaceSnapshot; selectedFeedbackId?: string; onRefresh: () => Promise<void>; request: (body: unknown) => Promise<unknown>; onNavigate: Navigate }) {
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [deleteNotice, setDeleteNotice] = useState<FeedbackNotice | null>(null);
  const [undoingDelete, setUndoingDelete] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleteBusy, setBulkDeleteBusy] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState("");
  const [bulkStopBusy, setBulkStopBusy] = useState(false);
  const [bulkActionError, setBulkActionError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [sourceFilters, setSourceFilters] = useState<string[]>([]);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [initialIntakeMode, setInitialIntakeMode] = useState<"manual" | "csv" | "conversation">("manual");
  const deletionStatus = useRef<HTMLDivElement>(null);
  const deletionTimer = useRef<number>(undefined);
  const noticeId = useRef(0);
  const snapshot = { ...sourceSnapshot, feedback: sourceSnapshot.feedback.filter((item) => !deletedIds.includes(item.id)) };
  const statusOptions = [
    { id: "completed", label: "Processed" }, { id: "processing", label: "Processing" }, { id: "failed", label: "Needs attention" }, { id: "cancelled", label: "Stopped" },
  ];
  const sourceOptions = [...new Set(snapshot.feedback.map((item) => item.source))].sort().map((source) => ({ id: source, label: source }));
  const filteredFeedback = snapshot.feedback.filter((item) => {
    const normalizedStatus = ["pending", "processing", "needs_review"].includes(item.analysisStatus) ? "processing"
      : ["complete", "completed"].includes(item.analysisStatus) ? "completed" : item.analysisStatus;
    const matchesStatus = statusFilters.length === 0 || statusFilters.includes(normalizedStatus);
    const matchesSource = sourceFilters.length === 0 || sourceFilters.includes(item.source);
    const search = query.trim().toLocaleLowerCase();
    return matchesStatus && matchesSource && (!search || [item.customerName, item.company, item.feedbackText, item.source].some((value) => value.toLocaleLowerCase().includes(search)));
  });
  const visibleIds = filteredFeedback.map((item) => item.id);
  const activeSelectedIds = selectedIds.filter((id) => visibleIds.includes(id));
  const selectedProcessingIds = snapshot.feedback.filter((item) => activeSelectedIds.includes(item.id) && ["pending", "processing", "needs_review"].includes(item.analysisStatus)).map((item) => item.id);
  const allSelected = filteredFeedback.length > 0 && activeSelectedIds.length === filteredFeedback.length;

  function showDeleteNotice(next: Omit<FeedbackNotice, "id">) {
    window.clearTimeout(deletionTimer.current);
    setDeleteNotice({ ...next, id: ++noticeId.current });
    deletionTimer.current = window.setTimeout(() => setDeleteNotice(null), 7_000);
    requestAnimationFrame(() => deletionStatus.current?.focus());
  }

  useEffect(() => {
    const requestedMode = new URLSearchParams(window.location.search).get("onboardingAction");
    if (requestedMode === "manual" || requestedMode === "csv" || requestedMode === "conversation") {
      setInitialIntakeMode(requestedMode);
      setIntakeOpen(true);
    }
    return () => window.clearTimeout(deletionTimer.current);
  }, []);

  async function removeFeedback(id: string) {
    await request({ action: "delete-feedback", feedbackId: id });
    setDeletedIds((current) => [...current, id]);
    setSelectedIds((current) => current.filter((selectedId) => selectedId !== id));
    showDeleteNotice({ message: "1 feedback item deleted.", undoIds: [id] });
    try { await onRefresh(); } catch { showDeleteNotice({ message: "Feedback deleted. Refresh the page to update the remaining workspace data.", undoIds: [id] }); }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((selectedId) => selectedId !== id) : [...current, id]);
  }

  function toggleAll() {
    setSelectedIds(allSelected ? [] : visibleIds);
  }

  async function stopProcessing(ids: string[]) {
    const response = await request({ action: "stop-feedback-processing", feedbackIds: ids }) as { stoppedCount: number };
    const message = response.stoppedCount === 1 ? "Processing stopped for 1 feedback item." : `Processing stopped for ${response.stoppedCount} feedback items.`;
    showDeleteNotice({ message });
    try { await onRefresh(); } catch { showDeleteNotice({ message: `${message} Refresh the page to update its status.` }); }
  }

  async function stopSelectedProcessing() {
    if (selectedProcessingIds.length === 0) return;
    setBulkStopBusy(true); setBulkActionError("");
    try { await stopProcessing(selectedProcessingIds); }
    catch (reason) { setBulkActionError(reason instanceof Error ? reason.message : "Could not stop the selected feedback processing."); }
    finally { setBulkStopBusy(false); }
  }

  async function deleteSelectedFeedback() {
    const ids = [...activeSelectedIds];
    if (ids.length === 0) return;
    setBulkDeleteBusy(true); setBulkDeleteError("");
    try {
      await request({ action: "delete-feedback-bulk", feedbackIds: ids });
      setDeletedIds((current) => [...new Set([...current, ...ids])]);
      setSelectedIds([]);
      setBulkDeleteOpen(false);
      showDeleteNotice({ message: `${ids.length} feedback ${ids.length === 1 ? "item" : "items"} deleted.`, undoIds: ids });
      try { await onRefresh(); } catch { showDeleteNotice({ message: `${ids.length} feedback ${ids.length === 1 ? "item was" : "items were"} deleted. Refresh the page to update the remaining workspace data.`, undoIds: ids }); }
    } catch (reason) {
      setBulkDeleteError(reason instanceof Error && /still being analyzed|unavailable in your workspace/.test(reason.message)
        ? reason.message
        : "Could not delete the selected feedback. Please try again, or refresh and sign in if your session expired.");
    } finally { setBulkDeleteBusy(false); }
  }

  async function undoFeedbackDeletion() {
    const ids = deleteNotice?.undoIds ?? [];
    if (ids.length === 0 || undoingDelete) return;
    window.clearTimeout(deletionTimer.current);
    setUndoingDelete(true);
    showDeleteNotice({ message: "Restoring feedback…", tone: "info" });
    try {
      await request({ action: "restore-feedback-bulk", feedbackIds: ids });
      setDeletedIds((current) => current.filter((id) => !ids.includes(id)));
      await onRefresh();
      showDeleteNotice({ message: `${ids.length} feedback ${ids.length === 1 ? "item" : "items"} restored.` });
    } catch (reason) {
      showDeleteNotice({ message: reason instanceof Error ? reason.message : "Could not restore the deleted feedback.", undoIds: ids, tone: "error" });
    } finally {
      setUndoingDelete(false);
    }
  }

  const selected = snapshot.feedback.find((item) => item.id === selectedFeedbackId);
  if (selected) return <div className="workspace-view record-workspace-view"><FeedbackDetail feedback={selected} snapshot={snapshot} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onDelete={() => removeFeedback(selected.id).then(() => onNavigate("Customer Feedback"))} onStop={() => stopProcessing([selected.id])} /></div>;
  return <div className="workspace-view feedback-view">
    <div data-walkthrough="feedback-header"><SectionHeader title="Customer Feedback" description="Every customer report, in their own words, with Happy Morse’s reading of it."><WorkspaceStatus snapshot={sourceSnapshot} request={request} onRefresh={onRefresh} /><button className="teal-action" data-walkthrough="feedback-add" onClick={() => setIntakeOpen(true)}>＋ Add feedback</button></SectionHeader></div>
    <div key={deleteNotice?.id ?? "empty"} ref={deletionStatus} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true" className={`feedback-delete-status hm-notification-${deleteNotice?.tone ?? "success"}`}>
      {deleteNotice && <>{deleteNotice.message}{deleteNotice.undoIds?.length && <button type="button" className="pm-link" disabled={undoingDelete} onClick={undoFeedbackDeletion}>Undo</button>}</>}
    </div>
    {bulkActionError && <p className="workflow-error feedback-bulk-error" role="alert">{bulkActionError}</p>}
    {snapshot.feedback.length === 0
      ? <EmptyState title="Start with customer evidence" copy="Add feedback manually or import a CSV. Every item is preserved as its own evidence record." action={<button className="teal-action" onClick={() => setIntakeOpen(true)}>Add feedback</button>} />
      : <div className="feedback-list-page">
        <div className="collection-toolbar" data-walkthrough="feedback-filters" role="search" aria-label="Filter customer feedback">
          <label className="collection-search"><span>Search feedback</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Customer, company, source, or report" /></label>
          <MultiSelectFilter label="Status" allLabel="All statuses" options={statusOptions} selected={statusFilters} onChange={setStatusFilters} />
          <MultiSelectFilter label="Source" allLabel="All sources" options={sourceOptions} selected={sourceFilters} onChange={setSourceFilters} />
          <span className="collection-result-count" role="status">{filteredFeedback.length} of {snapshot.feedback.length}</span>
        </div>
        <div className="list-count">
          <div className="list-count-summary"><b>{activeSelectedIds.length ? `${activeSelectedIds.length} selected` : "Customer feedback"}</b><span>{filteredFeedback.length} visible</span></div>
          <div className="feedback-bulk-actions" data-walkthrough="feedback-bulk-actions">
            <button type="button" disabled={bulkStopBusy || filteredFeedback.length === 0} aria-pressed={allSelected} onClick={toggleAll}>{allSelected ? "Deselect all" : "Select all"}</button>
            {selectedProcessingIds.length > 0 && <button type="button" className="bulk-stop-trigger" disabled={bulkStopBusy} onClick={stopSelectedProcessing}>
              {bulkStopBusy ? "Stopping…" : `Stop processing (${selectedProcessingIds.length})`}
            </button>}
            <button type="button" className="bulk-delete-trigger" disabled={activeSelectedIds.length === 0 || selectedProcessingIds.length > 0 || bulkStopBusy} title={selectedProcessingIds.length > 0 ? "Stop processing the selected items before deleting them." : undefined} onClick={() => { setBulkDeleteError(""); setBulkDeleteOpen(true); }}>
              Delete selected{activeSelectedIds.length > 0 ? ` (${activeSelectedIds.length})` : ""}
            </button>
          </div>
        </div>
        <section className="feedback-list" data-walkthrough="feedback-list" aria-label="Feedback list">
          {filteredFeedback.map((item) => {
            const isBulkSelected = activeSelectedIds.includes(item.id);
            return <article className={`feedback-card ${isBulkSelected ? "bulk-selected" : ""}`} key={item.id}>
              <input
                type="checkbox"
                className="feedback-select"
                checked={isBulkSelected}
                aria-label={`Select feedback from ${item.customerName}`}
                onChange={() => toggleSelected(item.id)}
              />
              <button type="button" className="feedback-record" onClick={() => onNavigate("Customer Feedback", item.id)} aria-label={`Open feedback from ${item.customerName}`}>
                <span className="customer-avatar">{initials(item.customerName)}</span>
                <div><div className="record-person"><b>{item.customerName}</b><span>{item.company}</span><time>{formatDate(item.occurredAt)}</time></div><p>{item.feedbackText}</p><div className="record-tags"><Pill>{item.source}</Pill>{item.analysis ? <Pill tone={item.analysis.productRelevant ? "blue" : "neutral"}>{item.analysis.productRelevant ? item.analysis.productArea : "Not product relevant"}</Pill> : <Pill tone={item.analysisStatus === "failed" ? "coral" : item.analysisStatus === "cancelled" ? "neutral" : "gold"}>{label(item.analysisStatus)}</Pill>}</div></div>
              </button>
              <FeedbackDestination feedback={item} onNavigate={onNavigate} compact />
              {["pending", "processing", "needs_review"].includes(item.analysisStatus)
                ? <StopFeedbackProcessingButton customer={item.customerName} onStop={() => stopProcessing([item.id])} />
                : <DeleteFeedbackButton customer={item.customerName} onDelete={() => removeFeedback(item.id)} />}
            </article>;
          })}
          {filteredFeedback.length === 0 && <div className="collection-empty"><b>No feedback matches these filters</b><p>Change the search, status, or source filters to see more items.</p><button type="button" className="secondary-action" onClick={() => { setQuery(""); setStatusFilters([]); setSourceFilters([]); }}>Clear filters</button></div>}
        </section>
      </div>}
    {bulkDeleteOpen && <BulkDeleteFeedbackModal count={activeSelectedIds.length} busy={bulkDeleteBusy} error={bulkDeleteError} onClose={() => setBulkDeleteOpen(false)} onConfirm={deleteSelectedFeedback} />}
    {intakeOpen && <FeedbackIntake initialMode={initialIntakeMode} onClose={() => setIntakeOpen(false)} onComplete={onRefresh} request={request} onNavigate={onNavigate} />}
  </div>;
}

function ProductMemory({ snapshot, onNavigate }: { snapshot: WorkspaceSnapshot; onNavigate: Navigate }) {
  const [query, setQuery] = useState("");
  const [decisionFilters, setDecisionFilters] = useState<string[]>([]);
  const [reviewFilters, setReviewFilters] = useState<string[]>([]);
  const reviewCount = snapshot.decisions.filter((item) => item.needsReview).length;
  const search = query.trim().toLocaleLowerCase();
  const decisionOptions = [...new Set(snapshot.decisions.map((item) => item.decision))].sort().map((decision) => ({ id: decision, label: label(decision) }));
  const reviewOptions = [{ id: "current", label: "Current" }, { id: "needs_review", label: "Needs another look" }];
  const filteredDecisions = snapshot.decisions.filter((item) => {
    const reviewState = item.needsReview ? "needs_review" : "current";
    return (decisionFilters.length === 0 || decisionFilters.includes(item.decision))
      && (reviewFilters.length === 0 || reviewFilters.includes(reviewState))
      && (!search || [item.opportunityTitle, item.rationale, item.decisionMakerName].some((value) => value.toLocaleLowerCase().includes(search)));
  });
  return <div className="workspace-view memory-view">
    <div data-walkthrough="history-header"><SectionHeader title="Decision History" description="Every product decision, why it was made, and the evidence available at the time." /></div>
    {reviewCount > 0 && <div className="memory-callout" data-walkthrough="history-review"><span>↺</span><div><b>{reviewCount} {reviewCount === 1 ? "decision needs" : "decisions need"} another look</b><p>A recorded reconsideration condition has now been met.</p></div><button onClick={() => onNavigate("Decision Inbox")}>Review</button></div>}
    <div data-walkthrough="history-content">{snapshot.decisions.length === 0 ? <EmptyState title="No decisions yet" copy="Decisions you make on customer problems are recorded here with their reasons and evidence." /> : <>
      <div className="collection-toolbar" data-walkthrough="history-filters" role="search" aria-label="Filter Decision History"><label className="collection-search"><span>Search decisions</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Problem, rationale, or decision maker" /></label><MultiSelectFilter label="Decision" allLabel="All decisions" options={decisionOptions} selected={decisionFilters} onChange={setDecisionFilters} /><MultiSelectFilter label="Review state" allLabel="All review states" options={reviewOptions} selected={reviewFilters} onChange={setReviewFilters} /><span className="collection-result-count" role="status">{filteredDecisions.length} of {snapshot.decisions.length}</span></div>
      <section className="decision-history" aria-label="Recorded product decisions">
      <header className="decision-history-head"><span>Customer problem</span><span>Decision</span><span>Decision date</span><span>Decision maker</span><span>Evidence</span></header>
      {filteredDecisions.map((item) => <article className={item.needsReview ? "changed" : ""} key={item.id}>
        <div className="memory-decision-summary">
          <div className="memory-feature">{item.needsReview && <span className="changed-dot" />}<div><h2><button className="pm-link" onClick={() => onNavigate("Customer Problems", item.mergedInto?.id ?? item.opportunityId)}>{item.opportunityTitle}</button></h2>{item.mergedInto && <small>Merged into {item.mergedInto.title}</small>}</div></div>
          <p className="memory-rationale">{item.rationale}</p>
          {item.reconsiderationCondition && <p className="memory-condition"><b>Reconsider if</b> {item.reconsiderationCondition}</p>}
          {item.needsReview && <p className="memory-change"><b>Needs another look</b>{item.reviewReason && <> · {item.reviewReason}</>}</p>}
        </div>
        <div className="memory-decision-cell"><small>Decision</small><Pill tone={item.decision === "accepted" ? "progress" : item.decision === "rejected" ? "purple" : "neutral"}>{label(item.decision)}</Pill></div>
        <div className="memory-decision-cell"><small>Decision date</small><time>{formatDate(item.createdAt)}</time></div>
        <div className="memory-decision-cell"><small>Decision maker</small><span>{item.decisionMakerName}</span></div>
        <div className="memory-decision-cell memory-evidence"><small>Evidence</small><b>{item.evidenceSnapshot.feedbackCount} {item.evidenceSnapshot.feedbackCount === 1 ? "report" : "reports"}</b><span>{item.evidenceSnapshot.affectedAccounts.length} {item.evidenceSnapshot.affectedAccounts.length === 1 ? "company" : "companies"}</span></div>
      </article>)}
      {filteredDecisions.length === 0 && <div className="collection-empty"><b>No decisions match these filters</b><p>Change the search, decision, or review-state filters to see more items.</p><button type="button" className="secondary-action" onClick={() => { setQuery(""); setDecisionFilters([]); setReviewFilters([]); }}>Clear filters</button></div>}
    </section></>}</div>
  </div>;
}

export default function ProductWorkflowSection({ name, selectedId, onNavigate }: { name: ProductSection; selectedId?: string; onNavigate: Navigate }) {
  const { snapshot, error, load, request } = useWorkspaceSnapshot();
  if (error) return <div className="workspace-view"><EmptyState title="Happy Morse couldn’t load this workspace" copy={error} action={<button className="teal-action" onClick={() => { load().catch(() => undefined); }}>Try again</button>} /></div>;
  if (!snapshot) return <div className="workspace-view workflow-loading"><MorseLoader /></div>;
  switch (name) {
    case "Customer Feedback": return <FeedbackScreen snapshot={snapshot} selectedFeedbackId={selectedId} onRefresh={load} request={request} onNavigate={onNavigate} />;
    case "Customer Problems": return <ProblemsScreen snapshot={snapshot} selectedOpportunityId={selectedId} onRefresh={load} request={request} onNavigate={onNavigate} />;
    case "Decision History": return <ProductMemory snapshot={snapshot} onNavigate={onNavigate} />;
  }
}

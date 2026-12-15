"use client";

import Papa from "papaparse";
import { useEffect, useRef, useState } from "react";
import { Badge as Pill, MorseLoader, MultiSelectFilter, PageHeader as SectionHeader } from "@happymorse/design-system";
import type { ProductContextInput, ProductContextItemView, ProductContextType, WorkspaceSnapshot } from "@happymorse/product-intelligence/contracts";
import { BackNavigation, WorkDemandRow, WorkspaceStatus, formatMoney, plainLabel, type Navigate } from "./pm-workflow";
import { useDialog } from "./use-dialog";
import { send, useWorkspaceSnapshot } from "./use-workspace";
import { safeExternalUrl } from "@/lib/safe-url";

const contextTypes: Array<{ value: ProductContextType; label: string }> = [
  { value: "product_area", label: "Product Area" },
  { value: "feature", label: "Feature" },
  { value: "known_bug", label: "Known Bug" },
  { value: "backlog_item", label: "Backlog Item" },
  { value: "roadmap_item", label: "Roadmap Item" },
  { value: "existing_work", label: "Existing Work" },
  { value: "product_strategy", label: "Product Strategy" },
];

const csvFields: Array<[keyof ProductContextInput, string, boolean]> = [
  ["type", "Type", true], ["title", "Title", true], ["description", "Description", true],
  ["status", "Status", false], ["productAreaName", "Product Area", false], ["source", "Source", false],
  ["externalId", "External ID", false], ["url", "URL", false], ["createdDate", "Created date", false], ["updatedDate", "Updated date", false],
];

function label(value: string) {
  return plainLabel(value);
}

function ContextIntake({ snapshot, onClose, onComplete }: { snapshot: WorkspaceSnapshot; onClose: () => void; onComplete: () => Promise<void> }) {
  const [mode, setMode] = useState<"manual" | "csv">("manual");
  const [type, setType] = useState<ProductContextType>("feature");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Partial<Record<keyof ProductContextInput, string>>>({});
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const dialog = useDialog<HTMLElement>(onClose, { busy });

  const request = (body: unknown) => send("/api/product", { method: "POST", body: JSON.stringify(body) }, "This work item could not be saved. Try again.");

  async function submitManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      const result = await request({ action: "add-product-context", input: {
        type,
        title: String(data.get("title") || ""),
        description: String(data.get("description") || ""),
        status: String(data.get("status") || "active"),
        productAreaName: type === "product_area" ? "" : String(data.get("productAreaName") || ""),
        source: String(data.get("source") || "manual"),
        externalId: String(data.get("externalId") || ""),
        url: String(data.get("url") || ""),
        createdDate: String(data.get("createdDate") || ""),
        updatedDate: String(data.get("updatedDate") || ""),
      } });
      if (result.status === "failed") throw new Error(result.error || "The record was saved but could not be queued for indexing");
      await onComplete(); onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "This Product Backlog item could not be saved"); }
    finally { setBusy(false); }
  }

  function readCsv(file?: File) {
    if (!file) return;
    setFileName(file.name); setError("");
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: true, complete: ({ data, meta, errors }) => {
      if (errors.length) { setError(errors[0]?.message || "The CSV could not be read"); return; }
      const fields = meta.fields ?? [];
      setHeaders(fields); setRows(data);
      const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
      setMapping(Object.fromEntries(csvFields.map(([key]) => [key, fields.find((field) => normalized(field) === normalized(key)) || ""])));
    } });
  }

  async function importCsv() {
    const inputs = rows.map((row) => {
      const input = Object.fromEntries(csvFields.map(([key]) => [key, mapping[key] ? row[mapping[key]!] || "" : ""]));
      input.type = String(input.type).trim().toLowerCase().replace(/[\s/-]+/g, "_");
      return input;
    });
    if (inputs.some((input) => !input.type || !input.title || !input.description)) { setError("Map Type, Title, and Description before importing."); return; }
    setBusy(true); setError("");
    try {
      const result = await request({ action: "import-product-context", inputs });
      await onComplete();
      const failed = Array.isArray(result.results) ? result.results.filter((item: { status?: string }) => item.status === "failed") : [];
      if (failed.length > 0) {
        setError(`${inputs.length - failed.length} records were imported. ${failed.length} failed and can be corrected and retried.`);
      } else onClose();
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The CSV import could not be completed"); }
    finally { setBusy(false); }
  }

  return <div className="workflow-modal-backdrop"><section ref={dialog} tabIndex={-1} className="workflow-modal context-modal" role="dialog" aria-modal="true" aria-labelledby="context-intake-title"><header><div><h2 id="context-intake-title">Add product work</h2><p>Add a feature, bug, backlog item, roadmap item, or other known work so customer reports can be filed without creating duplicate problems.</p></div><button type="button" aria-label="Close form" disabled={busy} onClick={onClose}>×</button></header><div className="intake-tabs"><button className={mode === "manual" ? "active" : ""} onClick={() => setMode("manual")}>Manual entry</button><button className={mode === "csv" ? "active" : ""} onClick={() => setMode("csv")}>CSV import</button></div>{mode === "manual" ? <form className="workflow-form context-form" onSubmit={submitManual}><label>Type<select ref={firstFieldRef} data-autofocus value={type} onChange={(event) => setType(event.target.value as ProductContextType)}>{contextTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label>Status<input name="status" defaultValue={type === "product_area" ? "active" : "planned"} disabled={type === "product_area"} /></label><label className="full">{type === "product_area" ? "Product Area name" : "Title"}<input name="title" required maxLength={300} /></label><label className="full">Description<textarea name="description" required rows={5} /></label>{type !== "product_area" && <><label>Product Area<select name="productAreaName" defaultValue=""><option value="">No Product Area</option>{snapshot.productAreas.map((area) => <option key={area.id} value={area.name}>{area.name}</option>)}</select></label><label>Source<input name="source" defaultValue="manual" /></label><label>External ID <span className="optional">Optional</span><input name="externalId" /></label><label>URL <span className="optional">Optional</span><input name="url" type="url" /></label><label>Original created date <span className="optional">Optional</span><input name="createdDate" type="date" /></label><label>Original updated date <span className="optional">Optional</span><input name="updatedDate" type="date" /></label></>}{error && <p className="workflow-error full" role="alert">{error}</p>}<footer className="full"><button type="button" className="secondary-action" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="teal-action" disabled={busy}>{busy ? "Saving…" : `Save ${label(type)}`}</button></footer></form> : <div className="csv-intake"><label className="csv-drop"><input type="file" accept=".csv,text/csv" onChange={(event) => readCsv(event.target.files?.[0])} /><span>↑</span><b>{fileName || "Choose a CSV file"}</b><small>You will map its columns before import.</small></label>{headers.length > 0 && <><div className="mapping-intro"><b>Map your columns</b><span>{rows.length} rows found</span></div><div className="column-mapping">{csvFields.map(([key, fieldLabel, required]) => <label key={key}><span>{fieldLabel}{required && " *"}</span><select value={mapping[key] || ""} onChange={(event) => setMapping((current) => ({ ...current, [key]: event.target.value }))}><option value="">Do not import</option>{headers.map((header) => <option key={header}>{header}</option>)}</select></label>)}</div></>}{error && <p className="workflow-error" role="alert">{error}</p>}<footer><button type="button" className="secondary-action" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="teal-action" disabled={busy || rows.length === 0} onClick={importCsv}>{busy ? "Importing…" : `Import ${rows.length || ""} records`}</button></footer></div>}</section></div>;
}

function BacklogDetail({ item, request, onRefresh, onNavigate }: { item: ProductContextItemView; request: (body: unknown) => Promise<unknown>; onRefresh: () => Promise<void>; onNavigate: Navigate }) {
  return <div className="record-page backlog-record-page">
    <header className="record-page-header"><BackNavigation section="Product Backlog" onNavigate={onNavigate} /><span className="record-page-location">Work item detail</span></header>
    <main className="record-page-content">
      <div className="record-title-block"><div className="pm-detail-pills"><Pill tone={item.type === "known_bug" ? "coral" : item.type === "feature" ? "blue" : "neutral"}>{label(item.type)}</Pill><Pill tone={item.semanticStatus === "failed" ? "coral" : item.semanticStatus === "indexed" ? "progress" : "gold"}>{item.semanticStatus === "indexed" ? "Searchable" : item.semanticStatus === "failed" ? "Indexing failed" : "Pending indexing"}</Pill></div><p className="record-eyebrow">{item.demand.identifier || "Product work"}</p><h1>{item.title}</h1><p>{item.description}</p></div>
      <div className="record-page-grid"><div className="record-page-primary"><section className="record-section"><h2>Customer demand</h2>{item.feedbackCount > 0 ? <WorkDemandRow item={item} request={request} onRefresh={onRefresh} /> : <p className="pm-muted">No customer feedback is linked to this work yet.</p>}</section>{item.planningSummary && <section className="record-section"><h2>Planning</h2><p>{item.planningSummary}</p></section>}</div><aside className="record-page-secondary"><section className="record-metadata"><h2>Work item details</h2><dl><div><dt>Status</dt><dd>{label(item.status)}</dd></div><div><dt>Product area</dt><dd>{item.productArea?.name || "No product area"}</dd></div><div><dt>Source</dt><dd>{item.source === "linear" ? "Linear" : label(item.source)}</dd></div><div><dt>Customer reports</dt><dd>{item.feedbackCount}</dd></div><div><dt>Affected companies</dt><dd>{item.affectedAccounts.length}</dd></div><div><dt>Last evidence</dt><dd>{item.demand.lastEvidenceAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(item.demand.lastEvidenceAt)) : "None"}</dd></div></dl>{safeExternalUrl(item.url) && <a className="secondary-action record-external-link" href={safeExternalUrl(item.url)!} target="_blank" rel="noreferrer">Open in {item.source === "linear" ? "Linear" : "source"} ↗</a>}</section></aside></div>
    </main>
  </div>;
}

export default function ProductContextScreen({ focusId, onNavigate }: { focusId?: string; onNavigate: Navigate }) {
  const { snapshot, error, load, request } = useWorkspaceSnapshot();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilters, setTypeFilters] = useState<ProductContextType[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("onboardingAction") === "product-context") setOpen(true);
  }, []);
  if (!snapshot) return <div className="workspace-view context-view">{error ? <div className="workflow-error" role="alert">{error}</div> : <div className="workflow-loading"><MorseLoader /></div>}</div>;
  // Work customers are asking about comes first.
  const items = [...snapshot.productContext].sort((left, right) => right.feedbackCount - left.feedbackCount || right.updatedAt.localeCompare(left.updatedAt));
  const selected = items.find((item) => item.id === focusId);
  if (selected) return <div className="workspace-view record-workspace-view"><BacklogDetail item={selected} request={request} onRefresh={load} onNavigate={onNavigate} /></div>;
  const search = query.trim().toLocaleLowerCase();
  const typeOptions = contextTypes.filter((type) => type.value !== "product_area").map((type) => ({ id: type.value, label: type.label }));
  const statusOptions = [...new Set(items.map((item) => item.status))].sort().map((status) => ({ id: status, label: label(status) }));
  const filtered = items.filter((item) => (typeFilters.length === 0 || typeFilters.includes(item.type))
    && (statusFilters.length === 0 || statusFilters.includes(item.status))
    && (!search || [item.title, item.description, item.productArea?.name || "", item.demand.identifier || ""].some((value) => value.toLocaleLowerCase().includes(search))));
  return <div className="workspace-view context-view">
    <div data-walkthrough="backlog-header"><SectionHeader title="Product Backlog" description="Features, bugs, backlog, roadmap, and delivery work already known to your team. Customer reports are linked here instead of creating duplicate problems."><WorkspaceStatus snapshot={snapshot} request={request} onRefresh={load} onNavigate={onNavigate} /><button className="teal-action" data-walkthrough="backlog-add" onClick={() => setOpen(true)}>＋ Add work</button></SectionHeader></div>
    <section className="context-summary" data-walkthrough="backlog-summary"><div><strong>{snapshot.productContext.length}</strong><span>Work items</span></div><div><strong>{snapshot.productContext.filter((item) => item.feedbackCount > 0).length}</strong><span>With customer demand</span></div><div><strong>{snapshot.productContext.reduce((sum, item) => sum + item.feedbackCount, 0)}</strong><span>Customer reports filed</span></div></section>
    {snapshot.productContext.length === 0 ? <section className="workflow-empty"><span>◇</span><h2>Build your Product Backlog</h2><p>Connect Linear in Integrations, or add features, bugs, backlog, and roadmap items by hand or from a CSV.</p><button className="teal-action" onClick={() => setOpen(true)}>Add work</button></section> : <>
      <div className="collection-toolbar" data-walkthrough="backlog-filters" role="search" aria-label="Filter Product Backlog"><label className="collection-search"><span>Search work</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title, ID, product area, or description" /></label><MultiSelectFilter label="Type" allLabel="All types" options={typeOptions} selected={typeFilters} onChange={setTypeFilters} /><MultiSelectFilter label="Status" allLabel="All statuses" options={statusOptions} selected={statusFilters} onChange={setStatusFilters} /><span className="collection-result-count" role="status">{filtered.length} of {items.length}</span></div>
      <section className="context-catalog" data-walkthrough="backlog-list"><header><span>Work item</span><span>Type</span><span>Status</span><span>Customer demand</span><span>Last report</span></header>{filtered.map((item) => <button type="button" key={item.id} className="context-record-trigger" onClick={() => onNavigate("Product Backlog", item.id)} aria-label={`Open work item: ${item.title}`}><div><h2>{item.demand.identifier ? `${item.demand.identifier} ` : ""}{item.title}</h2><p>{item.description}</p><small>{item.productArea?.name || "No product area"} · {item.source === "linear" ? "Linear" : item.source}</small></div><Pill tone={item.type === "known_bug" ? "coral" : item.type === "feature" ? "blue" : "neutral"}>{label(item.type)}</Pill><span className="context-status">{label(item.status)}{item.planningSummary && <small className="hm-planning">{item.planningSummary}</small>}</span><span className="context-demand"><b>{item.feedbackCount}</b> {item.feedbackCount === 1 ? "report" : "reports"}<small>{item.affectedAccounts.length} {item.affectedAccounts.length === 1 ? "company" : "companies"}{item.demand.totalArr ? ` · ${formatMoney(item.demand.totalArr, item.demand.currency)} ARR` : ""}</small></span><span className="context-status">{item.demand.lastEvidenceAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(item.demand.lastEvidenceAt)) : "—"}</span></button>)}{filtered.length === 0 && <div className="collection-empty"><b>No work matches these filters</b><p>Change the search or filters to see more items.</p><button type="button" className="secondary-action" onClick={() => { setQuery(""); setTypeFilters([]); setStatusFilters([]); }}>Clear filters</button></div>}</section>
    </>}
    {open && <ContextIntake snapshot={snapshot} onClose={() => setOpen(false)} onComplete={load} />}
  </div>;
}

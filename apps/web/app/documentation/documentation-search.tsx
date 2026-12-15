"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

const topics = [
  { id: "access", label: "Sign up and invite access", description: "Invite codes, requesting access, and returning users", keywords: "login log in sign up code request email" },
  { id: "getting-started", label: "Getting started", description: "The shortest path to your first useful result", keywords: "setup workspace new user start" },
  { id: "home", label: "Home and analytics", description: "Setup checklist, charts, metrics, and date ranges", keywords: "dashboard graph chart date filter coverage trend" },
  { id: "navigation", label: "Finding your way around", description: "Sidebar, filters, status, themes, and keyboard use", keywords: "navigation sidebar search theme accessibility" },
  { id: "decision-inbox", label: "Decision Inbox", description: "Review questions, evidence, actions, and undo", keywords: "approve review dismiss keep separate merge match" },
  { id: "customer-feedback", label: "Customer Feedback", description: "Manual entry, CSV, calls, processing, and corrections", keywords: "import upload transcript delete move source" },
  { id: "customer-problems", label: "Customer Problems", description: "Grouped demand, decisions, and problem details", keywords: "commit not now decline decide reports" },
  { id: "impact", label: "Impact score and trend", description: "How reach, ARR, severity, and recency affect rank", keywords: "ranking score revenue growing quiet" },
  { id: "product-backlog", label: "Product Backlog", description: "Features, bugs, roadmap items, and existing work", keywords: "linear jira csv product context work" },
  { id: "documents", label: "Documents", description: "Briefs, PRDs, revisions, citations, and exports", keywords: "prd pdf markdown docx approve ai" },
  { id: "sending-work", label: "Sending work to your tools", description: "Create tickets or publish approved documents", keywords: "delivery linear jira notion ticket status" },
  { id: "decision-history", label: "Decision History", description: "Past decisions, reasons, and reconsideration", keywords: "audit rationale revisit history" },
  { id: "integrations", label: "Integrations", description: "Connect, configure, sync, reconnect, or disconnect", keywords: "slack intercom notion linear jira oauth" },
  { id: "walkthroughs", label: "Guided walkthroughs", description: "Replay tours inside your real workspace", keywords: "tour coachmark help replay" },
  { id: "routines", label: "Everyday routines", description: "Practical flows for calls, planning, and weekly review", keywords: "workflow monday planning customer call" },
  { id: "glossary", label: "What the labels mean", description: "Plain-language definitions for product terms", keywords: "status meaning processed searchable" },
  { id: "troubleshooting", label: "FAQs and troubleshooting", description: "Common questions, errors, and support", keywords: "problem failed error help faq" },
] as const;

function SearchIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="10.8" cy="10.8" r="6.3" />
    <path d="m15.5 15.5 4.3 4.3" />
  </svg>;
}

export default function DocumentationSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const normalized = query.trim().toLowerCase();
  const results = useMemo(() => normalized
    ? topics.filter((topic) => `${topic.label} ${topic.description} ${topic.keywords}`.toLowerCase().includes(normalized)).slice(0, 8)
    : topics.slice(0, 5), [normalized]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    window.requestAnimationFrame(() => trigger.current?.focus());
  }, []);

  useEffect(() => {
    setPortalTarget(document.getElementById("documentation-root"));
  }, []);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  }, [close]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.requestAnimationFrame(() => input.current?.focus());
    return () => { document.body.style.overflow = previousOverflow; };
  }, [open]);

  const dialog = open && portalTarget ? createPortal(
    <div className="doc-search-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="doc-search-dialog" role="dialog" aria-modal="true" aria-labelledby="documentation-search-title">
        <header>
          <label htmlFor="documentation-search"><span><SearchIcon /></span><input ref={input} id="documentation-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search features, actions, or questions" autoComplete="off" /></label>
          <button type="button" onClick={close} aria-label="Close search">Esc</button>
        </header>
        <div className="doc-search-heading"><b id="documentation-search-title">{normalized ? "Search results" : "Popular topics"}</b><span>{results.length} {results.length === 1 ? "topic" : "topics"}</span></div>
        <nav className="doc-search-results" aria-label="Documentation search results">
          {results.length > 0 ? results.map((topic) => <a key={topic.id} href={`#${topic.id}`} onClick={close}><span><b>{topic.label}</b><small>{topic.description}</small></span><i aria-hidden="true">→</i></a>) : <p>No guide topics match “{query}”. Try a feature name such as feedback, decisions, or integrations.</p>}
        </nav>
        <footer><span>Type to filter topics</span><span><kbd>Esc</kbd> close</span></footer>
      </section>
    </div>,
    portalTarget,
  ) : null;

  return <>
    <div className="doc-search">
      <button ref={trigger} type="button" className="doc-search-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <span><SearchIcon /></span><b>Search the user guide</b><kbd>⌘ K</kbd>
      </button>
    </div>
    {dialog}
  </>;
}

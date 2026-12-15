"use client";

import { useEffect, useState } from "react";
import { Badge as Pill } from "@happymorse/design-system";
import type { ArtifactView } from "@happymorse/product-intelligence/contracts";
import { artifactContentToMarkdown } from "@happymorse/product-intelligence/artifact-format";
import { ArtifactDocument, downloadArtifactMarkdown, exportArtifactDocx, exportArtifactPdf } from "./artifact-document";
import { SendToTools } from "./delivery";
import { useDialog } from "./use-dialog";
import { formatDate, plainLabel, type Navigate, type Refresh, type Request } from "./pm-workflow";

// A document belongs to the problem it was written for, so it opens on top of that problem.
export function ArtifactModal({ artifact, request, onRefresh, onNavigate, onClose }: { artifact: ArtifactView; request: Request; onRefresh: Refresh; onNavigate: Navigate; onClose: () => void }) {
  const dialog = useDialog<HTMLElement>(onClose);
  return <div className="workflow-modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section ref={dialog} tabIndex={-1} className="workflow-modal hm-document-modal" role="dialog" aria-modal="true" aria-label={artifact.title}>
      <ArtifactEditor artifact={artifact} request={request} onRefresh={onRefresh} onNavigate={onNavigate} onClose={onClose} />
    </section>
  </div>;
}

export function ArtifactEditor({ artifact, request, onRefresh, onNavigate, onClose }: { artifact: ArtifactView; request: Request; onRefresh: Refresh; onNavigate: Navigate; onClose?: () => void }) {
  const [tab, setTab] = useState<"document" | "history">("document");
  const documentMarkdown = artifactContentToMarkdown(artifact.content, artifact.title);
  const [content, setContent] = useState(documentMarkdown);
  const [editing, setEditing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState("");
  const [exporting, setExporting] = useState<"pdf" | "docx" | "">("");
  const [error, setError] = useState("");
  useEffect(() => { setContent(documentMarkdown); setEditing(false); }, [artifact.id, artifact.content]);
  async function act(body: unknown, state: string) {
    setBusy(state); setError("");
    try { await request(body); await onRefresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the document"); }
    finally { setBusy(""); }
  }
  const subtitle = `${artifact.type} · ${artifact.opportunityTitle} · v${artifact.currentVersion}${artifact.status === "approved" ? " · Approved" : " · Draft"}`;
  const exportInput = { title: artifact.title, subtitle, markdown: editing ? content : documentMarkdown, citations: artifact.citations };
  async function exportFile(kind: "pdf" | "docx") {
    setExporting(kind); setError("");
    try {
      if (kind === "pdf") await exportArtifactPdf(exportInput);
      else await exportArtifactDocx(exportInput);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not export ${kind.toUpperCase()}`);
    } finally { setExporting(""); }
  }
  return <section className="artifact-editor">
    <div className="editor-header">
      <div className="artifact-heading"><Pill tone="blue">{artifact.type}</Pill><h2>{artifact.title}</h2><p>For <b>{artifact.opportunityTitle}</b><span aria-hidden="true"> · </span>v{artifact.currentVersion}</p></div>
      <div className="artifact-header-actions">
        <div className="artifact-export-actions" role="group" aria-label="Export document">
          <button type="button" className="secondary-action" disabled={!!exporting} onClick={() => exportFile("pdf")}>{exporting === "pdf" ? "Exporting…" : "Export PDF"}</button>
          <button type="button" className="secondary-action" onClick={() => downloadArtifactMarkdown({ title: artifact.title, markdown: editing ? content : documentMarkdown })}>Export Markdown</button>
          <button type="button" className="secondary-action" disabled={!!exporting} onClick={() => exportFile("docx")}>{exporting === "docx" ? "Exporting…" : "Export DOCX"}</button>
        </div>
        <div className="artifact-primary-actions" role="group" aria-label="Document actions">
          {onClose && <button type="button" className="secondary-action close-action" onClick={onClose} aria-label="Close document">Close</button>}
          {artifact.status !== "approved" && <button type="button" className="teal-action approval-action" disabled={!!busy} onClick={() => act({ action: "approve-artifact", artifactId: artifact.id }, "approve")}>{busy === "approve" ? "Approving…" : "Approve"}</button>}
        </div>
      </div>
    </div>
    <div className="editor-tabs" role="tablist" aria-label="Document views">
      <button type="button" role="tab" aria-controls={`artifact-document-${artifact.id}`} aria-selected={tab === "document"} className={tab === "document" ? "active" : ""} onClick={() => setTab("document")}><span aria-hidden="true">▤</span>Document</button>
      <button type="button" role="tab" aria-controls={`artifact-history-${artifact.id}`} aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}><span aria-hidden="true">↺</span>Version history</button>
    </div>
    {tab === "document" ? <div id={`artifact-document-${artifact.id}`} className="artifact-workspace" role="tabpanel">
      {editing ? <textarea className="artifact-content-editor" value={content} onChange={(event) => setContent(event.target.value)} aria-label="Document content (Markdown)" /> : <ArtifactDocument markdown={documentMarkdown} citations={artifact.citations} onOpenFeedback={() => { onClose?.(); onNavigate("Customer Feedback"); }} />}
      {artifact.status !== "approved" && <div className="artifact-edit-actions">
        {editing ? <><button className="secondary-action" onClick={() => { setContent(documentMarkdown); setEditing(false); }}>Cancel</button><button className="secondary-action" disabled={!!busy || content === documentMarkdown} onClick={async () => { await act({ action: "save-artifact", artifactId: artifact.id, content }, "save"); setEditing(false); }}>{busy === "save" ? "Saving…" : "Save revision"}</button></> : <button className="secondary-action" onClick={() => setEditing(true)}>Edit</button>}
        <div className="ai-revision"><label className="hm-visually-hidden" htmlFor={`revise-${artifact.id}`}>Revision instructions for AI</label><input id={`revise-${artifact.id}`} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Ask AI to revise this document…" /><button className="secondary-action" disabled={!!busy || instruction.trim().length < 3} onClick={async () => { await act({ action: "revise-artifact", artifactId: artifact.id, instruction }, "revise"); setInstruction(""); }}>{busy === "revise" ? "Revising…" : "✦ Revise with AI"}</button></div>
      </div>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
      {artifact.status === "approved" ? <SendToTools entity={{ entityType: "artifact", entityId: artifact.id }} description={artifact.type === "User Stories" || artifact.type === "PRD" ? "Turns this document into a parent ticket with one child ticket per story or requirement, or publishes it as a Notion page." : "Sends this document as a ticket with the customer evidence, or publishes it as a Notion page."} />
        : <p className="pm-muted hm-approve-hint">Approve this document to send it to Linear, Jira, or Notion.</p>}
    </div> : <div id={`artifact-history-${artifact.id}`} className="version-history" role="tabpanel"><h3>Version history</h3>{artifact.versions.map((version) => <div key={version.id}><span>v{version.version}</span><p><b>{plainLabel(version.generationType)}{version.revisionInstruction ? ` — ${version.revisionInstruction}` : ""}</b><small>{version.createdByName} · {formatDate(version.createdAt)}</small></p></div>)}</div>}
  </section>;
}

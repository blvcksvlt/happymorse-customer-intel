"use client";

import { Fragment, useState } from "react";
import {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownList,
} from "@happymorse/product-intelligence/artifact-format";
import { safeExternalUrl } from "@/lib/safe-url";
import { buildArtifactDocx, buildArtifactPdf, cleanArtifactMarkdown, safeFilename, type ExportInput } from "@/lib/artifact-export";

export type Citation = { kind: "feedback" | "work" | "decision"; id: string; label: string; detail: string; quote?: string; url?: string | null };
type CitationContext = { citations: Record<string, Citation>; active: string | null; setActive: (key: string | null) => void };

function CitationChip({ id, context }: { id: string; context: CitationContext }) {
  const citation = context.citations[id];
  if (!citation) return <sup className="artifact-citation missing" title="This citation key does not match any evidence">[{id}]</sup>;
  return <button type="button" className={`artifact-citation ${context.active === id ? "active" : ""}`} onClick={() => context.setActive(context.active === id ? null : id)} aria-label={`Evidence ${id}: ${citation.label}`}>{id}</button>;
}

function Inline({ parts, context }: { parts: MarkdownInline[]; context?: CitationContext }) {
  return <>{parts.map((part, index) => part.type === "citation" ? (context ? <CitationChip key={index} id={part.text} context={context} /> : <sup key={index}>[{part.text}]</sup>)
    : part.type === "strong" ? <strong key={index}>{part.text}</strong>
    : part.type === "em" ? <em key={index}>{part.text}</em>
      : part.type === "code" ? <code key={index}>{part.text}</code>
        : <Fragment key={index}>{part.text}</Fragment>)}</>;
}

function List({ list, context }: { list: MarkdownList; context?: CitationContext }) {
  const items = list.items.map((item, index) => <li key={index}><Inline parts={item.inline} context={context} />{item.children && <List list={item.children} context={context} />}</li>);
  return list.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
}

function Block({ block, context }: { block: MarkdownBlock; context?: CitationContext }) {
  if (block.type === "heading") {
    const Tag = `h${Math.min(block.level + 1, 6)}` as "h2";
    return <Tag><Inline parts={block.inline} context={context} /></Tag>;
  }
  if (block.type === "paragraph") return <p><Inline parts={block.inline} context={context} /></p>;
  if (block.type === "quote") return <blockquote><Inline parts={block.inline} context={context} /></blockquote>;
  if (block.type === "rule") return <hr />;
  if (block.type === "code") return <pre><code>{block.text}</code></pre>;
  if (block.type === "table") {
    return <div className="artifact-table-scroll"><table><thead><tr>{block.header.map((cell, index) => <th key={index}><Inline parts={cell} context={context} /></th>)}</tr></thead><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={index}><Inline parts={cell} context={context} /></td>)}</tr>)}</tbody></table></div>;
  }
  return <List list={block} context={context} />;
}

// Text is rendered as React nodes (never injected HTML), so model output cannot execute markup.
export function ArtifactDocument({ markdown, citations = {}, onOpenFeedback }: { markdown: string; citations?: Record<string, Citation>; onOpenFeedback?: (id: string) => void }) {
  const [active, setActive] = useState<string | null>(null);
  const context: CitationContext = { citations, active, setActive };
  const current = active ? citations[active] : null;
  const keys = Object.keys(citations);
  return <article className="artifact-document">
    {parseMarkdown(markdown).map((block, index) => <Block key={index} block={block} context={context} />)}
    {current && <aside className="artifact-citation-card" role="status">
      <div><b>{active} · {current.label}</b><button type="button" onClick={() => setActive(null)} aria-label="Close evidence">×</button></div>
      <small>{current.detail}</small>
      {current.quote && <blockquote>“{current.quote}”</blockquote>}
      {current.kind === "feedback" && onOpenFeedback && <button type="button" className="secondary-action" onClick={() => onOpenFeedback(current.id)}>Open in Customer Feedback</button>}
      {safeExternalUrl(current.url) && <a href={safeExternalUrl(current.url)!} target="_blank" rel="noreferrer">Open ↗</a>}
    </aside>}
    {keys.length > 0 && <footer className="artifact-evidence-index"><h4>Evidence</h4><ol>{keys.map((key) => <li key={key}><button type="button" className="artifact-citation" onClick={() => setActive(key)}>{key}</button> {citations[key]!.label}<small> — {citations[key]!.detail}</small></li>)}</ol></footer>}
  </article>;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function exportArtifactPdf(input: ExportInput) {
  const pdf = await buildArtifactPdf(input);
  pdf.save(`${safeFilename(input.title)}.pdf`);
}

export async function exportArtifactDocx(input: ExportInput) {
  const { document, Packer } = await buildArtifactDocx(input);
  downloadBlob(await Packer.toBlob(document), `${safeFilename(input.title)}.docx`);
}

export function downloadArtifactMarkdown(input: { title: string; markdown: string }) {
  downloadBlob(new Blob([cleanArtifactMarkdown(input)], { type: "text/markdown;charset=utf-8" }), `${safeFilename(input.title)}.md`);
}

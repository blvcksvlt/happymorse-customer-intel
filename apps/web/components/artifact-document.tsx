"use client";

import { Fragment, useState } from "react";
import {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownList,
} from "@happymorse/product-intelligence/artifact-format";
import { safeExternalUrl } from "@/lib/safe-url";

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

function safeFilename(title: string) {
  return title.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "artifact";
}

function inlineText(parts: MarkdownInline[]) {
  return parts.map((part) => part.type === "citation" ? `[${part.text}]` : part.text).join("");
}

function stripInternalAppLinks(markdown: string) {
  return markdown
    .replace(/\[[^\]]*\]\(https?:\/\/[^)\s]+\/home\?[^)]*\)/gi, "")
    .replace(/https?:\/\/\S+\/home\?section=\S+/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function exportBlocks(markdown: string, title: string) {
  const blocks = parseMarkdown(stripInternalAppLinks(markdown));
  if (blocks[0]?.type === "heading" && blocks[0].level === 1 && inlineText(blocks[0].inline).trim().toLocaleLowerCase() === title.trim().toLocaleLowerCase()) return blocks.slice(1);
  return blocks;
}

function cleanArtifactMarkdown(input: { title: string; markdown: string }) {
  const withoutAppLinks = stripInternalAppLinks(input.markdown);
  const first = parseMarkdown(withoutAppLinks)[0];
  return first?.type === "heading" && first.level === 1 ? `${withoutAppLinks}\n` : `# ${input.title}\n\n${withoutAppLinks}\n`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function pdfSafe(value: string) {
  return value.replace(/[\u2013\u2014]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u2026/g, "...");
}

export async function exportArtifactPdf(input: { title: string; subtitle: string; markdown: string; citations?: Record<string, Citation> }) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait", compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 54;
  const contentWidth = pageWidth - margin * 2;
  let y = margin;

  function paintPage() {
    pdf.setFillColor(250, 248, 244);
    pdf.rect(0, 0, pageWidth, pageHeight, "F");
  }
  function nextPage() { pdf.addPage(); paintPage(); y = margin; }
  function ensure(height: number) { if (y + height > pageHeight - margin) nextPage(); }
  function text(value: string, options: { size?: number; style?: "normal" | "bold" | "italic"; color?: [number, number, number]; indent?: number; after?: number; lineHeight?: number } = {}) {
    const size = options.size ?? 10.5;
    const indent = options.indent ?? 0;
    const lineHeight = options.lineHeight ?? 1.45;
    pdf.setFont("helvetica", options.style ?? "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(...(options.color ?? [38, 48, 46]));
    const lines = pdf.splitTextToSize(pdfSafe(value), contentWidth - indent) as string[];
    const height = Math.max(size * lineHeight, lines.length * size * lineHeight);
    ensure(height + (options.after ?? 8));
    pdf.text(lines, margin + indent, y, { baseline: "top", lineHeightFactor: lineHeight });
    y += height + (options.after ?? 8);
  }
  function list(listBlock: MarkdownList, depth = 0) {
    listBlock.items.forEach((item, index) => {
      text(`${listBlock.ordered ? `${index + 1}.` : "•"} ${inlineText(item.inline)}`, { indent: 14 + depth * 14, after: 3 });
      if (item.children) list(item.children, depth + 1);
    });
    y += 4;
  }
  function table(block: Extract<MarkdownBlock, { type: "table" }>) {
    const columns = Math.max(block.header.length, 1);
    const cellWidth = contentWidth / columns;
    const rows = [block.header, ...block.rows];
    rows.forEach((row, rowIndex) => {
      pdf.setFont("helvetica", rowIndex === 0 ? "bold" : "normal");
      pdf.setFontSize(9);
      const cells = Array.from({ length: columns }, (_, index) => pdf.splitTextToSize(pdfSafe(inlineText(row[index] ?? [])), cellWidth - 12) as string[]);
      const rowHeight = Math.max(26, ...cells.map((lines) => lines.length * 12 + 12));
      ensure(rowHeight + 4);
      if (rowIndex === 0) { pdf.setFillColor(29, 76, 68); pdf.rect(margin, y, contentWidth, rowHeight, "F"); pdf.setTextColor(255, 255, 255); }
      else { pdf.setFillColor(rowIndex % 2 ? 255 : 244, rowIndex % 2 ? 255 : 247, rowIndex % 2 ? 255 : 246); pdf.rect(margin, y, contentWidth, rowHeight, "F"); pdf.setTextColor(38, 48, 46); }
      pdf.setDrawColor(217, 217, 217);
      cells.forEach((lines, index) => { pdf.rect(margin + index * cellWidth, y, cellWidth, rowHeight); pdf.text(lines, margin + index * cellWidth + 6, y + 7, { baseline: "top", lineHeightFactor: 1.3 }); });
      y += rowHeight;
    });
    y += 10;
  }

  paintPage();
  pdf.setProperties({ title: input.title, subject: input.subtitle, creator: "Happy Morse" });
  text(input.title, { size: 24, style: "bold", color: [20, 53, 47], after: 6, lineHeight: 1.2 });
  text(input.subtitle, { size: 9.5, style: "bold", color: [70, 91, 87], after: 24 });
  for (const block of exportBlocks(input.markdown, input.title)) {
    if (block.type === "heading") text(inlineText(block.inline), { size: block.level <= 2 ? 16 : block.level === 3 ? 13 : 11, style: "bold", color: [20, 53, 47], after: block.level <= 2 ? 10 : 7 });
    else if (block.type === "paragraph") text(inlineText(block.inline));
    else if (block.type === "quote") text(inlineText(block.inline), { style: "italic", color: [70, 91, 87], indent: 16, after: 10 });
    else if (block.type === "code") text(block.text, { size: 9, color: [50, 60, 58], indent: 10 });
    else if (block.type === "rule") y += 10;
    else if (block.type === "table") table(block);
    else list(block);
  }
  const citations = Object.entries(input.citations ?? {});
  if (citations.length) {
    text("Evidence", { size: 16, style: "bold", color: [20, 53, 47], after: 10 });
    citations.forEach(([key, citation]) => {
      text(`[${key}] ${citation.label}`, { style: "bold", after: 2 });
      text(citation.detail, { size: 9.5, color: [70, 91, 87], indent: 12, after: citation.quote ? 3 : 9 });
      if (citation.quote) text(`“${citation.quote}”`, { size: 9.5, style: "italic", color: [70, 91, 87], indent: 12, after: 9 });
    });
  }
  pdf.save(`${safeFilename(input.title)}.pdf`);
}

export async function exportArtifactDocx(input: { title: string; subtitle: string; markdown: string; citations?: Record<string, Citation> }) {
  const docx = await import("docx");
  const { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType } = docx;
  const ink = "183A33";
  const muted = "526B66";
  const border = { style: BorderStyle.SINGLE, size: 1, color: "D9D9D9" };
  const cellBorders = { top: border, bottom: border, left: border, right: border };
  const runs = (parts: MarkdownInline[], color = "202B29") => parts.map((part) => new TextRun({
    text: part.type === "citation" ? `[${part.text}]` : part.text,
    bold: part.type === "strong" || part.type === "citation",
    italics: part.type === "em",
    font: part.type === "code" ? "Aptos Mono" : "Aptos",
    color: part.type === "citation" ? ink : color,
    size: 22,
  }));
  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
  const wordTitle = input.title.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim() || "Product document";
  children.push(new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 120 }, children: [new TextRun({ text: wordTitle, bold: true, color: "000000", font: "Aptos Display", size: 40 })] }));
  children.push(new Paragraph({ spacing: { after: 360 }, children: [new TextRun({ text: input.subtitle, bold: true, color: muted, font: "Aptos", size: 19 })] }));
  function appendList(listBlock: MarkdownList, depth = 0) {
    listBlock.items.forEach((item, index) => {
      children.push(new Paragraph({
        ...(listBlock.ordered ? {} : { bullet: { level: Math.min(depth, 8) } }),
        indent: listBlock.ordered ? { left: 360 + depth * 280, hanging: 260 } : undefined,
        spacing: { after: 80 },
        children: listBlock.ordered ? [new TextRun({ text: `${index + 1}. `, bold: true, color: ink, font: "Aptos", size: 22 }), ...runs(item.inline)] : runs(item.inline),
      }));
      if (item.children) appendList(item.children, depth + 1);
    });
  }
  for (const block of exportBlocks(input.markdown, input.title)) {
    if (block.type === "heading") {
      const heading = block.level <= 2 ? HeadingLevel.HEADING_1 : block.level === 3 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
      children.push(new Paragraph({ heading, spacing: { before: 260, after: 120 }, keepNext: true, children: [new TextRun({ text: inlineText(block.inline), bold: true, color: "000000", font: "Aptos Display", size: block.level <= 2 ? 30 : block.level === 3 ? 26 : 23 })] }));
    } else if (block.type === "paragraph") children.push(new Paragraph({ spacing: { after: 180, line: 320 }, children: runs(block.inline) }));
    else if (block.type === "quote") children.push(new Paragraph({ indent: { left: 420, right: 300 }, spacing: { before: 80, after: 180, line: 320 }, children: [new TextRun({ text: inlineText(block.inline), italics: true, color: muted, font: "Aptos", size: 22 })] }));
    else if (block.type === "code") children.push(new Paragraph({ spacing: { after: 180 }, children: [new TextRun({ text: block.text, font: "Aptos Mono", color: "333333", size: 19 })] }));
    else if (block.type === "rule") children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    else if (block.type === "table") {
      const columns = Math.max(block.header.length, 1);
      const makeRow = (row: MarkdownInline[][], header: boolean, index: number) => new TableRow({ tableHeader: header, cantSplit: true, children: Array.from({ length: columns }, (_, column) => {
        const parts = row[column] ?? [];
        const cellRuns = header ? parts.map((part) => new TextRun({
          text: part.type === "citation" ? `[${part.text}]` : part.text,
          bold: true,
          italics: part.type === "em",
          font: part.type === "code" ? "Aptos Mono" : "Aptos",
          color: "FFFFFF",
          size: 20,
        })) : runs(parts);
        return new TableCell({
          width: { size: Math.floor(100 / columns), type: WidthType.PERCENTAGE },
          borders: cellBorders,
          shading: { type: ShadingType.CLEAR, fill: header ? ink : index % 2 ? "F5F7F6" : "FFFFFF" },
          margins: { top: 120, right: 140, bottom: 120, left: 140 },
          verticalAlign: VerticalAlign.CENTER,
          children: [new Paragraph({ alignment: AlignmentType.LEFT, children: cellRuns })],
        });
      }) });
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [makeRow(block.header, true, 0), ...block.rows.map((row, index) => makeRow(row, false, index))] }));
      children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    } else appendList(block);
  }
  const citations = Object.entries(input.citations ?? {});
  if (citations.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 300, after: 140 }, keepNext: true, children: [new TextRun({ text: "Evidence", bold: true, color: "000000", font: "Aptos Display", size: 30 })] }));
    citations.forEach(([key, citation]) => {
      children.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: `[${key}] ${citation.label}`, bold: true, color: ink, font: "Aptos", size: 21 })] }));
      children.push(new Paragraph({ indent: { left: 260 }, spacing: { after: citation.quote ? 60 : 160 }, children: [new TextRun({ text: citation.detail, color: muted, font: "Aptos", size: 20 })] }));
      if (citation.quote) children.push(new Paragraph({ indent: { left: 260 }, spacing: { after: 160 }, children: [new TextRun({ text: `“${citation.quote}”`, italics: true, color: muted, font: "Aptos", size: 20 })] }));
    });
  }
  const document = new Document({ creator: "Happy Morse", title: wordTitle, sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 } } },
    children,
  }] });
  downloadBlob(await Packer.toBlob(document), `${safeFilename(input.title)}.docx`);
}

export function downloadArtifactMarkdown(input: { title: string; markdown: string }) {
  downloadBlob(new Blob([cleanArtifactMarkdown(input)], { type: "text/markdown;charset=utf-8" }), `${safeFilename(input.title)}.md`);
}

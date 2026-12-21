// Client-safe helpers for artifact documents: models sometimes answer with JSON even when asked for
// Markdown, so artifacts are normalized to Markdown and parsed into a small block tree for rendering.

const acronyms = new Set(["id", "prd", "ui", "ux", "api", "arr", "mrr", "sla", "kpi", "fr", "nfr", "pdf", "csv"]);

function humanize(key: string) {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word, index) => acronyms.has(word.toLowerCase())
      ? word.toUpperCase()
      : index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word.toLowerCase())
    .join(" ");
}

function scalar(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value).trim();
}

function isScalar(value: unknown) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

// The first string field of an object is its headline (e.g. "requirement", "risk", "goal").
function headlineKey(item: Record<string, unknown>) {
  const preferred = ["title", "name", "requirement", "goal", "need", "risk", "signal", "case", "question", "story", "criterion", "feedback", "quote", "user", "summary", "description"];
  return preferred.find((key) => typeof item[key] === "string" && item[key])
    ?? Object.keys(item).find((key) => typeof item[key] === "string" && item[key] && key !== "id");
}

function objectListItem(item: Record<string, unknown>, indent: string): string[] {
  const key = headlineKey(item);
  const id = typeof item.id === "string" && key !== "id" ? `${item.id} — ` : "";
  const lines = [`${indent}- ${key ? `**${id}${scalar(item[key])}**` : id ? `**${id.slice(0, -3)}**` : ""}`.trimEnd()];
  for (const [field, value] of Object.entries(item)) {
    if (field === key || field === "id") continue;
    if (isScalar(value)) {
      const text = scalar(value);
      if (text) lines.push(`${indent}  - ${humanize(field)}: ${text}`);
    } else if (Array.isArray(value)) {
      const values = value.map(scalar).filter(Boolean);
      if (values.length) lines.push(`${indent}  - ${humanize(field)}: ${values.join("; ")}`);
    } else if (value && typeof value === "object") {
      lines.push(`${indent}  - ${humanize(field)}`, ...objectListItem(value as Record<string, unknown>, `${indent}    `).map((line) => line));
    }
  }
  return lines;
}

function section(key: string, value: unknown, depth: number): string[] {
  const text = scalar(value);
  if (isScalar(value)) return text ? [`${"#".repeat(Math.min(depth, 6))} ${humanize(key)}`, "", text, ""] : [];
  const heading = `${"#".repeat(Math.min(depth, 6))} ${humanize(key)}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const lines = [heading, ""];
    for (const item of value) {
      if (isScalar(item)) { const itemText = scalar(item); if (itemText) lines.push(`- ${itemText}`); }
      else if (Array.isArray(item)) lines.push(`- ${item.map(scalar).filter(Boolean).join("; ")}`);
      else lines.push(...objectListItem(item as Record<string, unknown>, ""));
    }
    return [...lines, ""];
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return [];
  // Short scalar fields read better as "Key: value" lines than as their own sub-headings.
  const facts = entries.filter(([, child]) => isScalar(child) && scalar(child) && String(child).length <= 160)
    .map(([childKey, child]) => `- **${humanize(childKey)}:** ${scalar(child)}`);
  const rest = entries.filter(([, child]) => !(isScalar(child) && String(child ?? "").length <= 160));
  return [heading, "", ...facts, ...(facts.length ? [""] : []), ...rest.flatMap(([childKey, child]) => section(childKey, child, depth + 1))];
}

function jsonToMarkdown(value: Record<string, unknown>, fallbackTitle?: string) {
  const { title, ...rest } = value;
  const lines = [`# ${scalar(title) ?? fallbackTitle ?? "Artifact"}`, ""];
  for (const [key, child] of Object.entries(rest)) lines.push(...section(key, child, 2));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function artifactContentToMarkdown(raw: string, fallbackTitle?: string) {
  const trimmed = raw.trim();
  const unfenced = trimmed.replace(/^```(?:json|markdown|md)?\s*\n?/i, "").replace(/\n?```\s*$/, "").trim();
  if (unfenced.startsWith("{")) {
    try {
      const parsed = JSON.parse(unfenced) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return jsonToMarkdown(parsed as Record<string, unknown>, fallbackTitle);
    } catch { /* Not JSON: keep the Markdown as written. */ }
  }
  return /^```(?:markdown|md)/i.test(trimmed) ? unfenced : trimmed;
}

export type MarkdownInline = { type: "text" | "strong" | "em" | "code" | "citation" | "link"; text: string; href?: string };
export type MarkdownListItem = { inline: MarkdownInline[]; children: MarkdownList | null };
export type MarkdownList = { type: "list"; ordered: boolean; items: MarkdownListItem[] };
export type MarkdownBlock =
  | { type: "heading"; level: number; inline: MarkdownInline[] }
  | { type: "paragraph"; inline: MarkdownInline[] }
  | { type: "quote"; inline: MarkdownInline[] }
  | { type: "rule" }
  | { type: "code"; text: string }
  | { type: "table"; header: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | MarkdownList;

export function parseInline(text: string): MarkdownInline[] {
  const parts: MarkdownInline[] = [];
  const pattern = /(\[[^\]^][^\]]*\]\(https?:\/\/[^)\s]+\)|\[\^[\d,]+\]|\[(?:E|W|D)\d+\]|`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > last) parts.push({ type: "text", text: text.slice(last, match.index) });
    const token = match[0];
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
    if (link) parts.push({ type: "link", text: link[1]!, href: link[2]! });
    else if (token.startsWith("[^")) parts.push({ type: "citation", text: token.slice(2, -1) });
    else if (/^\[(E|W|D)\d+\]$/.test(token)) parts.push({ type: "citation", text: token.slice(1, -1) });
    else if (token.startsWith("`")) parts.push({ type: "code", text: token.slice(1, -1) });
    else if (token.startsWith("**") || token.startsWith("__")) parts.push({ type: "strong", text: token.slice(2, -2) });
    else parts.push({ type: "em", text: token.slice(1, -1) });
    last = match.index! + token.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}

const listPattern = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function parseList(lines: string[], start: number): { list: MarkdownList; next: number } {
  const baseIndent = listPattern.exec(lines[start]!)![1]!.length;
  const ordered = /\d/.test(listPattern.exec(lines[start]!)![2]!);
  const list: MarkdownList = { type: "list", ordered, items: [] };
  let index = start;
  while (index < lines.length) {
    const match = listPattern.exec(lines[index]!);
    if (!match) {
      // A wrapped continuation line belongs to the previous item.
      const line = lines[index]!;
      if (line.trim() && /^\s+/.test(line) && list.items.length) {
        list.items.at(-1)!.inline.push({ type: "text", text: ` ${line.trim()}` });
        index += 1;
        continue;
      }
      break;
    }
    const indent = match[1]!.length;
    if (indent < baseIndent) break;
    if (indent > baseIndent && list.items.length) {
      const nested = parseList(lines, index);
      list.items.at(-1)!.children = nested.list;
      index = nested.next;
      continue;
    }
    list.items.push({ inline: parseInline(match[3]!), children: null });
    index += 1;
  }
  return { list, next: index };
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => parseInline(cell.trim()));
}

export function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) { index += 1; continue; }
    if (line.trim().startsWith("```")) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trim().startsWith("```")) body.push(lines[index++]!);
      blocks.push({ type: "code", text: body.join("\n") });
      index += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { blocks.push({ type: "heading", level: heading[1]!.length, inline: parseInline(heading[2]!.trim()) }); index += 1; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ type: "rule" }); index += 1; continue; }
    if (listPattern.test(line)) { const parsed = parseList(lines, index); blocks.push(parsed.list); index = parsed.next; continue; }
    if (line.trim().startsWith("|") && /^\s*\|?\s*:?-+/.test(lines[index + 1] ?? "")) {
      const header = tableCells(line);
      const rows: MarkdownInline[][][] = [];
      index += 2;
      while (index < lines.length && lines[index]!.trim().startsWith("|")) rows.push(tableCells(lines[index++]!));
      blocks.push({ type: "table", header, rows });
      continue;
    }
    if (line.trim().startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && lines[index]!.trim().startsWith(">")) quote.push(lines[index++]!.trim().replace(/^>\s?/, ""));
      blocks.push({ type: "quote", inline: parseInline(quote.join(" ")) });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index]!.trim() && !/^(#{1,6})\s/.test(lines[index]!) && !listPattern.test(lines[index]!)
      && !lines[index]!.trim().startsWith("```") && !lines[index]!.trim().startsWith(">") && !lines[index]!.trim().startsWith("|")) {
      paragraph.push(lines[index++]!.trim());
    }
    blocks.push({ type: "paragraph", inline: parseInline(paragraph.join(" ")) });
  }
  return blocks;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inlineHtml(parts: MarkdownInline[]) {
  return parts.map((part) => {
    const text = escapeHtml(part.text);
    return part.type === "strong" ? `<strong>${text}</strong>` : part.type === "em" ? `<em>${text}</em>` : part.type === "code" ? `<code>${text}</code>`
      : part.type === "citation" ? `<sup class="citation">${text}</sup>`
        : part.type === "link" && part.href ? `<a href="${escapeHtml(part.href)}">${text}</a>` : text;
  }).join("");
}

function listHtml(list: MarkdownList): string {
  const tag = list.ordered ? "ol" : "ul";
  return `<${tag}>${list.items.map((item) => `<li>${inlineHtml(item.inline)}${item.children ? listHtml(item.children) : ""}</li>`).join("")}</${tag}>`;
}

export function markdownToHtml(markdown: string) {
  return parseMarkdown(markdown).map((block) => {
    if (block.type === "heading") return `<h${block.level}>${inlineHtml(block.inline)}</h${block.level}>`;
    if (block.type === "paragraph") return `<p>${inlineHtml(block.inline)}</p>`;
    if (block.type === "quote") return `<blockquote>${inlineHtml(block.inline)}</blockquote>`;
    if (block.type === "rule") return "<hr />";
    if (block.type === "code") return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    if (block.type === "table") {
      return `<table><thead><tr>${block.header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join("")}</tr></thead><tbody>${block.rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
    return listHtml(block);
  }).join("\n");
}

const citationPattern = /\[(?:E|W|D)\d+\]/;
const claimSections = /problem|goal|requirement|user stor|acceptance|criteria|impact|success|outcome|scope|behavior|behaviour|observed|evidence|affected|summary|need/i;
const nonClaimSections = /open question|risk|non[- ]?goal|assumption|dependenc|traceab|appendix|citation|context/i;

// Flags statements in requirement-style sections that cite no evidence, and lists them under Open
// Questions, so unsupported content is visible instead of reading like established fact.
export function annotateUncitedClaims(markdown: string) {
  const lines = markdown.split("\n");
  let section = "";
  const flagged: string[] = [];
  const annotated = lines.map((line) => {
    const heading = /^(#{2,6})\s+(.*)$/.exec(line);
    if (heading) { section = heading[2]!; return line; }
    const isClaimSection = claimSections.test(section) && !nonClaimSections.test(section);
    const bullet = /^(\s{0,1}(?:[-*+]|\d+[.)])\s+)(.*)$/.exec(line);
    if (!isClaimSection || !bullet || citationPattern.test(line) || /needs evidence/i.test(line)) return line;
    const text = bullet[2]!.replace(/\*\*/g, "").trim();
    if (text.length < 12 || /:$/.test(text)) return line;
    flagged.push(text.length > 140 ? `${text.slice(0, 137)}…` : text);
    return `${line} _(needs evidence)_`;
  });
  if (flagged.length === 0) return markdown;
  const questions = ["", "### Statements without cited evidence", "", ...flagged.slice(0, 12).map((text) => `- Which customer evidence supports: "${text}"?`)];
  const openIndex = annotated.findIndex((line) => /^#{2,6}\s+open questions/i.test(line));
  if (openIndex >= 0) {
    let end = openIndex + 1;
    while (end < annotated.length && !/^#{1,2}\s+/.test(annotated[end]!)) end += 1;
    annotated.splice(end, 0, ...questions);
    return annotated.join("\n");
  }
  return [...annotated, "", "## Open Questions", ...questions].join("\n");
}

// ---------------------------------------------------------------------------------------------
// How a document is shown and exported: charts drawn with block characters become tables, and the
// [E1]-style evidence keys become small numbers that point to a Sources list at the end.

export type DocumentCitation = { kind: "feedback" | "work" | "decision"; id: string; label: string; detail: string; quote?: string | null; url?: string | null };

const chartGlyphs = /[\u2580-\u259F\u25A0\u25AA\u25AC]{2,}|[\u2580-\u259F]/;
const chartRow = /^\s*(?:\d+[.)]\s+)?(.*?)\s*[\u2580-\u259F\u25A0\u25AA\u25AC]+\s*(.*?)\s*$/;
const chartCaption = /^\s*each (?:block|bar|square|character)s? (?:represents?|equals?|is)\b/i;

function chartTable(rows: string[]) {
  const cells = rows.map((row) => chartRow.exec(row)).filter((match): match is RegExpExecArray => Boolean(match && match[1]))
    .map((match) => [match[1]!.replace(/\|/g, "/"), match[2]!.replace(/\|/g, "/")] as const);
  if (cells.length === 0) return [];
  const money = cells.every(([, value]) => /^[$€£¥]/.test(value));
  return [`| Item | ${money ? "Amount" : "Count"} |`, "| --- | --- |", ...cells.map(([label, value]) => `| ${label} | ${value || "–"} |`)];
}

/** Charts the AI drew with block characters (█) only print as broken text, so each becomes a two-column table. */
export function textChartsToTables(markdown: string) {
  const lines = markdown.split("\n");
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim().startsWith("```")) {
      let end = index + 1;
      while (end < lines.length && !lines[end]!.trim().startsWith("```")) end += 1;
      const body = lines.slice(index + 1, end).filter((row) => row.trim());
      if (body.length && body.every((row) => chartGlyphs.test(row))) {
        out.push(...chartTable(body));
        index = end;
        continue;
      }
      out.push(...lines.slice(index, end + 1));
      index = end;
      continue;
    }
    if (chartGlyphs.test(line) && !line.trim().startsWith("|")) {
      const rows: string[] = [];
      while (index < lines.length && chartGlyphs.test(lines[index]!)) rows.push(lines[index++]!);
      index -= 1;
      out.push(...chartTable(rows));
      continue;
    }
    if (chartCaption.test(line)) continue;
    out.push(line);
  }
  return out.join("\n");
}

/** Sections that describe or ask rather than claim, where an evidence number proves nothing. */
const uncitedSections = /context|background|overview|non[- ]?goal|out of scope|risk|open question|assumption|dependenc/i;
const citationRun = /(?:\s*\[(?:E|W|D)\d+\])+/g;

function sourceLine(citation: DocumentCitation) {
  const clean = (value: string) => value.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
  const title = citation.url ? `[${clean(citation.label)}](${citation.url})` : `**${clean(citation.label)}**`;
  const quote = citation.quote ? ` · “${clean(citation.quote)}”` : "";
  return `${title} · ${clean(citation.detail)}${quote}`;
}

/**
 * The document as people read it, in the app, in Jira, and as PDF or Word: no text charts, evidence
 * numbered in the order it is first cited (only on claims), and the numbered source lines those numbers
 * point to. The app shows the two apart; documentMarkdown joins them.
 */
export function documentParts(markdown: string, citations: Record<string, DocumentCitation> = {}) {
  const order: string[] = [];
  let section = "";
  let fenced = false;
  const body = textChartsToTables(markdown).split("\n").map((line) => {
    if (line.trim().startsWith("```")) { fenced = !fenced; return line; }
    if (fenced) return line;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { section = heading[2]!; return line.replace(citationRun, ""); }
    const cite = !uncitedSections.test(section);
    return line.replace(citationRun, (run) => {
      if (!cite) return "";
      const numbers = [...run.matchAll(/\[((?:E|W|D)\d+)\]/g)].map((match) => match[1]!).filter((key) => citations[key]).map((key) => {
        if (!order.includes(key)) order.push(key);
        return order.indexOf(key) + 1;
      });
      const unique = [...new Set(numbers)].sort((a, b) => a - b);
      return unique.length ? `[^${unique.join(",")}]` : "";
    }).replace(/\s+$/, "");
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const sources = order.map((key, index) => `${index + 1}. ${sourceLine(citations[key]!)}`);
  return { body, sources };
}

/** The document with its numbered sources at the end, for Jira, PDF and Word. */
export function documentMarkdown(markdown: string, citations: Record<string, DocumentCitation> = {}) {
  const { body, sources } = documentParts(markdown, citations);
  if (sources.length === 0) return body;
  return `${body}\n\n## Sources\n\n${sources.join("\n")}\n`;
}

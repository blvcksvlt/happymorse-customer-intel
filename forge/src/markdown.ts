export type AdfDoc = { type: "doc"; version: 1; content: unknown[] };

// Converts the small Markdown subset Happy Morse writes (headings, quotes, lists, bold, italics) to
// Atlassian Document Format, for Jira comments and issue descriptions and for showing documents.
// Pure, so the Jira pages can use it too.

function inlineMarkdown(text: string) {
  // **bold**, _italic_, [links](https://…) and [^1] evidence numbers, shown as superscript.
  const parts: unknown[] = [];
  const pattern = /(\[[^\]^][^\]]*\]\(https?:\/\/[^)\s]+\)|\[\^[\d,]+\]|\*\*[^*]+\*\*|_[^_]+_)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > last) parts.push({ type: "text", text: text.slice(last, match.index) });
    const token = match[0];
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
    parts.push(link
      ? { type: "text", text: link[1], marks: [{ type: "link", attrs: { href: link[2] } }] }
      : token.startsWith("[^")
        ? { type: "text", text: token.slice(2, -1), marks: [{ type: "subsup", attrs: { type: "sup" } }] }
        : token.startsWith("**")
          ? { type: "text", text: token.slice(2, -2), marks: [{ type: "strong" }] }
          : { type: "text", text: token.slice(1, -1), marks: [{ type: "em" }] });
    last = match.index! + token.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts.filter((part) => (part as { text: string }).text);
}

export function markdownToAdf(markdown: string): AdfDoc {
  const content: unknown[] = [];
  let quote: string[] = [];
  let list: string[] = [];
  let ordered: string[] = [];
  let code: string[] | null = null;
  let table: string[][] = [];
  const item = (line: string) => ({ type: "listItem", content: [{ type: "paragraph", content: inlineMarkdown(line || "-") }] });
  const cell = (text: string, header: boolean) => ({ type: header ? "tableHeader" : "tableCell", content: [{ type: "paragraph", content: inlineMarkdown(text) }] });
  const flush = () => {
    if (table.length) {
      content.push({ type: "table", attrs: { isNumberColumnEnabled: false, layout: "default" }, content: table.map((row, index) => ({ type: "tableRow", content: row.map((text) => cell(text, index === 0)) })) });
      table = [];
    }
    if (quote.length) { content.push({ type: "blockquote", content: quote.map((line) => ({ type: "paragraph", content: inlineMarkdown(line || " ") })) }); quote = []; }
    if (list.length) { content.push({ type: "bulletList", content: list.map(item) }); list = []; }
    if (ordered.length) { content.push({ type: "orderedList", content: ordered.map(item) }); ordered = []; }
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (code) {
      if (line.trim().startsWith("```")) { content.push({ type: "codeBlock", content: code.length ? [{ type: "text", text: code.join("\n") }] : [] }); code = null; }
      else code.push(raw);
      continue;
    }
    if (table.length && !/^\s*\|.*\|\s*$/.test(line)) flush();
    if (line.trim().startsWith("```")) { flush(); code = []; continue; }
    if (line.startsWith(">")) { if (list.length || ordered.length) flush(); quote.push(line.replace(/^>\s?/, "")); continue; }
    if (/^\s*[-*+] /.test(line)) { if (quote.length || ordered.length) flush(); list.push(line.replace(/^\s*[-*+] (\[[ xX]\] )?/, "")); continue; }
    if (/^\s*\d+[.)] /.test(line)) { if (quote.length || list.length) flush(); ordered.push(line.replace(/^\s*\d+[.)] /, "")); continue; }
    // Table rows collect into one table; the separator row is dropped.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (quote.length || list.length || ordered.length) flush();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((text) => text.trim());
      const width = table[0]?.length ?? cells.length;
      table.push(Array.from({ length: width }, (_, index) => cells[index] ?? ""));
      continue;
    }
    flush();
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { content.push({ type: "rule" }); continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) content.push({ type: "heading", attrs: { level: Math.min(heading[1]!.length + 1, 6) }, content: inlineMarkdown(heading[2]!) });
    else if (line.trim()) content.push({ type: "paragraph", content: inlineMarkdown(line) });
  }
  if (code) content.push({ type: "codeBlock", content: code.length ? [{ type: "text", text: code.join("\n") }] : [] });
  flush();
  return { type: "doc", version: 1, content: content.length ? content : [{ type: "paragraph", content: [{ type: "text", text: " " }] }] };
}

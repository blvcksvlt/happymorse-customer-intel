export type AdfDoc = { type: "doc"; version: 1; content: unknown[] };

// Converts the small Markdown subset Happy Morse writes (headings, quotes, lists, bold, italics) to
// Atlassian Document Format, for Jira comments and issue descriptions and for showing documents.
// Pure, so the Jira pages can use it too.

function inlineMarkdown(text: string) {
  // **bold** and _italic_ only: the evidence summaries Happy Morse writes use nothing else.
  const parts: unknown[] = [];
  const pattern = /(\*\*[^*]+\*\*|_[^_]+_)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > last) parts.push({ type: "text", text: text.slice(last, match.index) });
    const token = match[0];
    parts.push(token.startsWith("**")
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
  const item = (line: string) => ({ type: "listItem", content: [{ type: "paragraph", content: inlineMarkdown(line || "-") }] });
  const flush = () => {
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
    if (line.trim().startsWith("```")) { flush(); code = []; continue; }
    if (line.startsWith(">")) { if (list.length || ordered.length) flush(); quote.push(line.replace(/^>\s?/, "")); continue; }
    if (/^\s*[-*+] /.test(line)) { if (quote.length || ordered.length) flush(); list.push(line.replace(/^\s*[-*+] (\[[ xX]\] )?/, "")); continue; }
    if (/^\s*\d+[.)] /.test(line)) { if (quote.length || list.length) flush(); ordered.push(line.replace(/^\s*\d+[.)] /, "")); continue; }
    flush();
    // Tables become one line per row; separator rows are dropped.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      content.push({ type: "paragraph", content: inlineMarkdown(line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()).join(" · ")) });
      continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { content.push({ type: "rule" }); continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) content.push({ type: "heading", attrs: { level: Math.min(heading[1]!.length + 1, 6) }, content: inlineMarkdown(heading[2]!) });
    else if (line.trim()) content.push({ type: "paragraph", content: inlineMarkdown(line) });
  }
  if (code) content.push({ type: "codeBlock", content: code.length ? [{ type: "text", text: code.join("\n") }] : [] });
  flush();
  return { type: "doc", version: 1, content: content.length ? content : [{ type: "paragraph", content: [{ type: "text", text: " " }] }] };
}

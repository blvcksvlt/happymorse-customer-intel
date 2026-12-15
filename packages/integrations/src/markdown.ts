import { parseMarkdown, type MarkdownBlock, type MarkdownInline, type MarkdownList } from "@happymorse/product-intelligence/artifact-format";

// Happy Morse documents are Markdown. Jira needs Atlassian Document Format and Notion needs blocks, so
// the same parsed structure is rendered for each tool rather than pasting raw Markdown.

const urlPattern = /(https?:\/\/[^\s)]+)/g;

function splitUrls(text: string) {
  return text.split(urlPattern).filter(Boolean).map((part) => ({ text: part, url: /^https?:\/\//.test(part) ? part : null }));
}

// ---------- Atlassian Document Format (Jira) ----------

type AdfNode = Record<string, unknown>;

function adfText(parts: MarkdownInline[]): AdfNode[] {
  return parts.flatMap((part) => splitUrls(part.type === "citation" ? `[${part.text}]` : part.text).map((segment) => {
    const marks: AdfNode[] = [];
    if (part.type === "strong") marks.push({ type: "strong" });
    if (part.type === "em") marks.push({ type: "em" });
    if (part.type === "code") marks.push({ type: "code" });
    if (segment.url) marks.push({ type: "link", attrs: { href: segment.url } });
    return { type: "text", text: segment.text, ...(marks.length ? { marks } : {}) };
  })).filter((node) => (node.text as string).length > 0);
}

function adfParagraph(parts: MarkdownInline[]): AdfNode {
  const content = adfText(parts);
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

function adfList(list: MarkdownList): AdfNode {
  return {
    type: list.ordered ? "orderedList" : "bulletList",
    content: list.items.map((item) => ({ type: "listItem", content: [adfParagraph(item.inline), ...(item.children ? [adfList(item.children)] : [])] })),
  };
}

function adfBlock(block: MarkdownBlock): AdfNode[] {
  switch (block.type) {
    case "heading": return [{ type: "heading", attrs: { level: Math.min(Math.max(block.level, 1), 6) }, content: adfText(block.inline) }];
    case "paragraph": return [adfParagraph(block.inline)];
    case "quote": return [{ type: "blockquote", content: [adfParagraph(block.inline)] }];
    case "rule": return [{ type: "rule" }];
    case "code": return [{ type: "codeBlock", content: block.text ? [{ type: "text", text: block.text }] : [] }];
    case "table": return [
      { type: "table", content: [
        { type: "tableRow", content: block.header.map((cell) => ({ type: "tableHeader", content: [adfParagraph(cell)] })) },
        ...block.rows.map((row) => ({ type: "tableRow", content: row.map((cell) => ({ type: "tableCell", content: [adfParagraph(cell)] })) })),
      ] },
    ];
    case "list": return [adfList(block)];
  }
}

export function markdownToAdf(markdown: string) {
  const content = parseMarkdown(markdown).flatMap(adfBlock);
  return { type: "doc", version: 1, content: content.length ? content : [{ type: "paragraph" }] };
}

// Jira returns descriptions as ADF; reading them back only needs their text.
export function adfToText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const value = node as { type?: string; text?: string; content?: unknown[] };
  if (value.type === "text") return value.text ?? "";
  const inner = (value.content ?? []).map(adfToText).join(value.type === "doc" ? "\n" : "");
  return ["paragraph", "heading", "listItem", "blockquote", "codeBlock"].includes(value.type ?? "") ? `${inner}\n` : inner;
}

// ---------- Notion blocks ----------

type NotionBlock = Record<string, unknown>;
const notionTextLimit = 1_900;

function notionRichText(parts: MarkdownInline[]) {
  return parts.flatMap((part) => splitUrls(part.type === "citation" ? `[${part.text}]` : part.text).flatMap((segment) => {
    const chunks: string[] = [];
    for (let index = 0; index < segment.text.length; index += notionTextLimit) chunks.push(segment.text.slice(index, index + notionTextLimit));
    return chunks.map((chunk) => ({
      type: "text",
      text: { content: chunk, ...(segment.url ? { link: { url: segment.url } } : {}) },
      annotations: { bold: part.type === "strong", italic: part.type === "em", code: part.type === "code" },
    }));
  })).slice(0, 100);
}

function notionListItems(list: MarkdownList, depth: number): NotionBlock[] {
  const type = list.ordered ? "numbered_list_item" : "bulleted_list_item";
  return list.items.map((item): NotionBlock => ({
    object: "block", type,
    [type]: {
      rich_text: notionRichText(item.inline),
      // Notion accepts two levels of nesting in one request; deeper items are flattened.
      ...(item.children && depth < 1 ? { children: notionListItems(item.children, depth + 1) } : {}),
    },
  })).concat(depth >= 1 ? list.items.flatMap((item) => item.children ? notionListItems(item.children, depth) : []) : []);
}

function notionBlock(block: MarkdownBlock): NotionBlock[] {
  switch (block.type) {
    case "heading": {
      const type = block.level <= 1 ? "heading_1" : block.level === 2 ? "heading_2" : "heading_3";
      return [{ object: "block", type, [type]: { rich_text: notionRichText(block.inline) } }];
    }
    case "paragraph": return [{ object: "block", type: "paragraph", paragraph: { rich_text: notionRichText(block.inline) } }];
    case "quote": return [{ object: "block", type: "quote", quote: { rich_text: notionRichText(block.inline) } }];
    case "rule": return [{ object: "block", type: "divider", divider: {} }];
    case "code": return [{ object: "block", type: "code", code: { language: "plain text", rich_text: notionRichText([{ type: "text", text: block.text }]) } }];
    case "table": return [{
      object: "block", type: "table",
      table: {
        table_width: block.header.length, has_column_header: true, has_row_header: false,
        children: [block.header, ...block.rows].map((row) => ({
          object: "block", type: "table_row",
          table_row: { cells: Array.from({ length: block.header.length }, (_, index) => notionRichText(row[index] ?? [])) },
        })),
      },
    }];
    case "list": return notionListItems(block, 0);
  }
}

export function markdownToNotionBlocks(markdown: string) {
  return parseMarkdown(markdown).flatMap(notionBlock);
}

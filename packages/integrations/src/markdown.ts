import { parseMarkdown, type MarkdownBlock, type MarkdownInline, type MarkdownList } from "@happymorse/product-intelligence/artifact-format";

// Happy Morse documents are Markdown. Notion needs blocks, so the parsed structure is rendered as
// Notion blocks rather than pasting raw Markdown.

const urlPattern = /(https?:\/\/[^\s)]+)/g;

function splitUrls(text: string) {
  return text.split(urlPattern).filter(Boolean).map((part) => ({ text: part, url: /^https?:\/\//.test(part) ? part : null }));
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

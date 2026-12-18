import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Short-lived links that let a Jira user download a Happy Morse document in their browser. The Jira app
// asks for a link through its authenticated Forge call; the link itself carries no session, so it is
// signed, names one document in one workspace, and expires after ten minutes.

export type DownloadFormat = "md" | "doc" | "pdf";
type Payload = { o: string; a: string; f: DownloadFormat; e: number };

const LIFETIME_MS = 10 * 60_000;

function key() {
  const secret = process.env.DOWNLOAD_LINK_SECRET?.trim() || process.env.INNGEST_SIGNING_KEY?.trim() || process.env.DATABASE_URL?.trim();
  if (!secret) throw new Error("Downloads are not configured.");
  return createHash("sha256").update(`happymorse-download:${secret}`).digest();
}

const encode = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export function signDownload(organizationId: string, artifactId: string, format: DownloadFormat, now = Date.now()) {
  const body = encode(JSON.stringify({ o: organizationId, a: artifactId, f: format, e: now + LIFETIME_MS } satisfies Payload));
  return `${body}.${encode(createHmac("sha256", key()).update(body).digest())}`;
}

export function verifyDownload(token: string, now = Date.now()): Payload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", key()).update(body).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Payload;
    if (typeof payload.o !== "string" || typeof payload.a !== "string" || !["md", "doc", "pdf"].includes(payload.f) || payload.e < now) return null;
    return payload;
  } catch {
    return null;
  }
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (text: string) => escape(text)
  .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>")
  .replace(/`([^`]+)`/g, "<code>$1</code>");

/** A Word-readable HTML document from the Markdown Happy Morse writes (headings, lists, bold, paragraphs). */
export function markdownToWordHtml(title: string, markdown: string) {
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (heading) { close(); out.push(`<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`); }
    else if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((bullet ?? numbered)![1]!)}</li>`);
    } else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return `<html><head><meta charset="utf-8"><title>${escape(title)}</title><style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.4}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12pt}</style></head><body>${out.join("\n")}</body></html>`;
}

export function downloadFileName(title: string, format: DownloadFormat) {
  const base = title.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "document";
  return `${base}.${format === "doc" ? "docx" : format}`;
}

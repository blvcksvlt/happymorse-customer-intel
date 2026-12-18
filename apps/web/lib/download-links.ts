import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Short-lived links that let a Jira user download a Happy Morse document in their browser. The Jira app
// asks for a link through its authenticated Forge call; the link itself carries no session, so it is
// signed, names one document in one workspace, and expires after ten minutes.

export type DownloadFormat = "doc" | "pdf";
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
    if (typeof payload.o !== "string" || typeof payload.a !== "string" || !["doc", "pdf"].includes(payload.f) || payload.e < now) return null;
    return payload;
  } catch {
    return null;
  }
}

export function downloadFileName(title: string, format: DownloadFormat) {
  const base = title.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || "document";
  return `${base}.${format === "doc" ? "docx" : format}`;
}

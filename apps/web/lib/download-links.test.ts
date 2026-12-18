import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { downloadFileName, markdownToWordHtml, signDownload, verifyDownload } from "./download-links";

const previous = process.env.DOWNLOAD_LINK_SECRET;
beforeAll(() => { process.env.DOWNLOAD_LINK_SECRET = "test-secret"; });
afterAll(() => { process.env.DOWNLOAD_LINK_SECRET = previous; });

describe("document download links", () => {
  test("a signed link names one document and expires", () => {
    const token = signDownload("org_1", "11111111-1111-4111-8111-111111111111", "doc", 1_000);
    expect(verifyDownload(token, 2_000)).toMatchObject({ o: "org_1", a: "11111111-1111-4111-8111-111111111111", f: "doc" });
    expect(verifyDownload(token, 1_000 + 11 * 60_000)).toBeNull();
  });

  test("a changed link is refused", () => {
    const token = signDownload("org_1", "11111111-1111-4111-8111-111111111111", "md", 1_000);
    const [body, signature] = token.split(".");
    const forged = Buffer.from(JSON.parse(Buffer.from(body!, "base64url").toString()).o === "org_1" ? JSON.stringify({ o: "org_2", a: "x", f: "md", e: 9e15 }) : "").toString("base64url");
    expect(verifyDownload(`${forged}.${signature}`, 2_000)).toBeNull();
  });

  test("Word export keeps headings and lists and escapes HTML", () => {
    const html = markdownToWordHtml("PRD", "# Goal\n\n- **Fast** sign in\n- <script>\n\nDone.");
    expect(html).toContain("<h1>Goal</h1>");
    expect(html).toContain("<li><strong>Fast</strong> sign in</li>");
    expect(html).toContain("&lt;script&gt;");
    expect(downloadFileName("PRD: SAML sign-on (Okta)", "doc")).toBe("PRD-SAML-sign-on-Okta.docx");
  });
});

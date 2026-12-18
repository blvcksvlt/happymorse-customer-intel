import { getDatabase, schema, withTenantDatabase } from "@happymorse/database";
import { and, desc, eq } from "drizzle-orm";
import { downloadFileName, verifyDownload } from "@/lib/download-links";
import { buildArtifactDocx, buildArtifactPdf, cleanArtifactMarkdown } from "@/lib/artifact-export";

// Serves a Happy Morse document as a file, from a signed link the Jira app asked for (see download-links).
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("t") ?? "";
  const payload = verifyDownload(token);
  if (!payload) return new Response("This download link has expired. Go back to Jira and click Download again.", { status: 410, headers: { "content-type": "text/plain; charset=utf-8" } });
  const document = await withTenantDatabase(payload.o, async () => {
    const db = getDatabase();
    const [artifact] = await db.select().from(schema.artifacts)
      .where(and(eq(schema.artifacts.organizationId, payload.o), eq(schema.artifacts.id, payload.a))).limit(1);
    if (!artifact) return null;
    const [version] = await db.select().from(schema.artifactVersions)
      .where(and(eq(schema.artifactVersions.organizationId, payload.o), eq(schema.artifactVersions.artifactId, artifact.id)))
      .orderBy(desc(schema.artifactVersions.version)).limit(1);
    return version ? { title: artifact.title, type: artifact.type, version: version.version, content: version.content, citations: version.citations } : null;
  });
  if (!document) return new Response("This document no longer exists.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const input = { title: document.title, subtitle: `${document.type} · Version ${document.version} · Happy Morse`, markdown: document.content, citations: document.citations as never };
  const types = { md: "text/markdown; charset=utf-8", doc: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" } as const;
  let body: BodyInit;
  if (payload.f === "pdf") body = new Uint8Array((await buildArtifactPdf(input)).output("arraybuffer"));
  else if (payload.f === "doc") { const { document: docx, Packer } = await buildArtifactDocx(input); body = new Uint8Array(await Packer.toBuffer(docx)); }
  else body = cleanArtifactMarkdown({ title: document.title, markdown: document.content });
  return new Response(body, {
    headers: {
      "content-type": types[payload.f],
      "content-disposition": `attachment; filename="${downloadFileName(document.title, payload.f)}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

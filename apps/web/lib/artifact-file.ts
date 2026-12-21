import { getDatabase, schema, withTenantDatabase } from "@happymorse/database";
import { and, desc, eq } from "drizzle-orm";
import { downloadFileName, type DownloadFormat } from "@/lib/download-links";
import { buildArtifactDocx, buildArtifactPdf } from "@/lib/artifact-export";

// One version of a Happy Morse document as a Word or PDF file: for downloads, and for attaching to Jira issues.

export const fileTypes = { doc: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" } as const;

/** The file, or null when the document or version doesn't exist. Without a version, the latest one. */
export async function artifactFile(organizationId: string, artifactId: string, format: DownloadFormat, version?: number) {
  const document = await withTenantDatabase(organizationId, async () => {
    const db = getDatabase();
    const [artifact] = await db.select().from(schema.artifacts)
      .where(and(eq(schema.artifacts.organizationId, organizationId), eq(schema.artifacts.id, artifactId))).limit(1);
    if (!artifact) return null;
    const [row] = await db.select().from(schema.artifactVersions)
      .where(and(eq(schema.artifactVersions.organizationId, organizationId), eq(schema.artifactVersions.artifactId, artifact.id), ...(version ? [eq(schema.artifactVersions.version, version)] : [])))
      .orderBy(desc(schema.artifactVersions.version)).limit(1);
    return row ? { title: artifact.title, type: artifact.type, version: row.version, content: row.content, citations: row.citations } : null;
  });
  if (!document) return null;
  const input = { title: document.title, subtitle: `${document.type} · Version ${document.version} · Happy Morse`, markdown: document.content, citations: document.citations as never };
  let bytes: Uint8Array;
  if (format === "pdf") bytes = new Uint8Array((await buildArtifactPdf(input)).output("arraybuffer"));
  else { const { document: docx, Packer } = await buildArtifactDocx(input); bytes = new Uint8Array(await Packer.toBuffer(docx)); }
  return { bytes, contentType: fileTypes[format], version: document.version, fileName: downloadFileName(`${document.title} v${document.version}`, format) };
}

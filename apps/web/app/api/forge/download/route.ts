import { verifyDownload } from "@/lib/download-links";
import { artifactFile } from "@/lib/artifact-file";

// Serves a Happy Morse document as a file, from a signed link the Jira app asked for (see download-links).
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("t") ?? "";
  const payload = verifyDownload(token);
  if (!payload) return new Response("This download link has expired. Go back to Jira and click Download again.", { status: 410, headers: { "content-type": "text/plain; charset=utf-8" } });
  const file = await artifactFile(payload.o, payload.a, payload.f);
  if (!file) return new Response("This document no longer exists.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(file.bytes as BodyInit, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.fileName}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

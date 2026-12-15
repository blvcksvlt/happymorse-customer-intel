import { readLimitedText, RequestBodyTooLarge } from "@/lib/request-security";
import { completeIntegrationWebhook, handleJiraWebhook, webhookFingerprint } from "@happymorse/integrations";
import { enqueueJiraSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { withAdminDatabase } from "@happymorse/database";

// Jira dynamic webhooks. Each connection's URL carries its own secret, checked before anything happens.
async function handlePost(request: Request) {
  const url = new URL(request.url);
  const connectionId = url.searchParams.get("connection");
  const secret = url.searchParams.get("secret");
  if (!connectionId || !secret || !/^[0-9a-f-]{36}$/i.test(connectionId)) return NextResponse.json({ error: "Unknown webhook" }, { status: 401 });
  let rawBody: string;
  try { rawBody = await readLimitedText(request); }
  catch (error) { return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Webhook payload is too large" : "Webhook could not be read" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 }); }
  let payload: unknown;
  try { payload = JSON.parse(rawBody); } catch { return NextResponse.json({ error: "Invalid payload" }, { status: 400 }); }
  const result = await handleJiraWebhook({ connectionId, secret, payload, deliveryId: request.headers.get("x-atlassian-webhook-identifier") || webhookFingerprint(rawBody) });
  if (!result.accepted) return NextResponse.json({ error: "Unknown webhook" }, { status: 401 });
  if (result.duplicate) return NextResponse.json({ received: true, duplicate: true });
  if (result.syncRequested && "eventId" in result && result.eventId) {
    try {
      await enqueueJiraSync(result.organizationId);
      await completeIntegrationWebhook(result.eventId);
    } catch (error) {
      await completeIntegrationWebhook(result.eventId, error).catch(() => undefined);
      return NextResponse.json({ error: "Sync could not be queued" }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}

export function POST(request: Request) {
  return withAdminDatabase(() => handlePost(request));
}

import { readLimitedText, RequestBodyTooLarge } from "@/lib/request-security";
import { beginIntegrationWebhook, completeIntegrationWebhook, intercomConnectionsForApp, verifyIntercomWebhook, webhookFingerprint } from "@happymorse/integrations";
import { enqueueIntercomSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { withAdminDatabase } from "@happymorse/database";

// Intercom signs webhooks with HMAC-SHA1 of the raw body using the app's client secret.
async function handlePost(request: Request) {
  let rawBody: string;
  try { rawBody = await readLimitedText(request); }
  catch (error) { return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Webhook payload is too large" : "Webhook could not be read" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 }); }
  try {
    if (!verifyIntercomWebhook({ rawBody, signature: request.headers.get("x-hub-signature") })) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Intercom is not configured" }, { status: 503 });
  }
  let payload: { id?: string; topic?: string; app_id?: string; created_at?: number; data?: { item?: { id?: string } } };
  try { payload = JSON.parse(rawBody); } catch { return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 }); }
  if (!payload.app_id || !/^conversation\./.test(payload.topic ?? "")) return NextResponse.json({ received: true });
  const deliveryId = payload.id || `${payload.topic}:${payload.data?.item?.id ?? "unknown"}:${payload.created_at ?? webhookFingerprint(rawBody)}`;
  const delivery = await beginIntegrationWebhook({ provider: "intercom", deliveryId, eventType: payload.topic ?? "unknown", externalWorkspaceId: payload.app_id });
  if (delivery.duplicate) return NextResponse.json({ received: true, duplicate: true });
  try {
    for (const connection of await intercomConnectionsForApp(payload.app_id)) await enqueueIntercomSync(connection.organizationId);
    await completeIntegrationWebhook(delivery.eventId);
  } catch (error) {
    await completeIntegrationWebhook(delivery.eventId, error);
    return NextResponse.json({ error: "Sync could not be queued" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

export function POST(request: Request) {
  return withAdminDatabase(() => handlePost(request));
}

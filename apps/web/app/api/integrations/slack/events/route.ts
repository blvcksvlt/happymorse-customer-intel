import { readLimitedText, RequestBodyTooLarge } from "@/lib/request-security";
import { beginIntegrationWebhook, completeIntegrationWebhook, markSlackRevoked, slackConnectionsForTeam, verifySlackRequest } from "@happymorse/integrations";
import { enqueueSlackSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { withAdminDatabase } from "@happymorse/database";

// Slack Events API: new messages in feedback channels trigger a (debounced) import.
async function handlePost(request: Request) {
  let rawBody: string;
  try { rawBody = await readLimitedText(request); }
  catch (error) { return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Webhook payload is too large" : "Webhook could not be read" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 }); }
  try {
    if (!verifySlackRequest({ rawBody, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature") })) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Slack is not configured" }, { status: 503 });
  }
  let payload: { type?: string; challenge?: string; team_id?: string; event_id?: string; event?: { type?: string; channel?: string; subtype?: string; bot_id?: string } };
  try { payload = JSON.parse(rawBody); } catch { return NextResponse.json({ error: "Invalid payload" }, { status: 400 }); }
  if (payload.type === "url_verification") return NextResponse.json({ challenge: payload.challenge });
  if (payload.type !== "event_callback" || !payload.team_id || !payload.event) return NextResponse.json({ received: true });
  if (!payload.event_id) return NextResponse.json({ error: "Missing Slack event ID" }, { status: 400 });
  const delivery = await beginIntegrationWebhook({ provider: "slack", deliveryId: payload.event_id, eventType: payload.event.type ?? "unknown", externalWorkspaceId: payload.team_id });
  if (delivery.duplicate) return NextResponse.json({ received: true, duplicate: true });
  try {
    if (["app_uninstalled", "tokens_revoked"].includes(payload.event.type ?? "")) {
      await markSlackRevoked(payload.team_id);
      await completeIntegrationWebhook(delivery.eventId);
      return NextResponse.json({ received: true });
    }
    if (payload.event.type !== "message" || payload.event.bot_id || payload.event.subtype === "bot_message") {
      await completeIntegrationWebhook(delivery.eventId);
      return NextResponse.json({ received: true });
    }
    const channel = payload.event.channel;
    // One Slack workspace can feed several Happy Morse workspaces; each one that watches this channel imports.
    const listening = (await slackConnectionsForTeam(payload.team_id))
      .filter((connection) => channel && ((connection.metadata.feedbackChannelIds as string[] | undefined) ?? []).includes(channel));
    for (const connection of listening) {
      await enqueueSlackSync(connection.organizationId);
    }
    await completeIntegrationWebhook(delivery.eventId);
    return NextResponse.json({ received: true });
  } catch (error) {
    await completeIntegrationWebhook(delivery.eventId, error);
    return NextResponse.json({ error: "Import could not be queued" }, { status: 500 });
  }
}

export function POST(request: Request) {
  return withAdminDatabase(() => handlePost(request));
}

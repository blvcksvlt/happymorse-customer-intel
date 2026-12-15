import { acceptLinearWebhook, completeLinearWebhook, failLinearSyncDispatch, reconcileLinearRevocation, requestLinearSync, verifyLinearWebhook } from "@happymorse/integrations";
import { readLimitedText, RequestBodyTooLarge } from "@/lib/request-security";
import { enqueueLinearSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { withAdminDatabase } from "@happymorse/database";

async function handlePost(request: Request) {
  let rawBody: string;
  try { rawBody = await readLimitedText(request); }
  catch (error) { return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Webhook payload is too large" : "Webhook could not be read" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 }); }
  let payload: Record<string, any>;
  try { payload = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 }); }
  try {
    // Linear sends the delivery time as `webhookTimestamp` in the signed body; the header is a fallback.
    if (!verifyLinearWebhook({
      rawBody,
      signature: request.headers.get("linear-signature"),
      timestamp: payload.webhookTimestamp ?? request.headers.get("linear-timestamp"),
    })) return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  } catch {
    return NextResponse.json({ error: "Linear webhooks are not configured" }, { status: 503 });
  }
  const deliveryId = request.headers.get("linear-delivery");
  const eventType = request.headers.get("linear-event") || String(payload.type || "unknown");
  const workspaceId = typeof payload.organizationId === "string"
    ? payload.organizationId
    : typeof payload.organization?.id === "string" ? payload.organization.id : null;
  if (!deliveryId) return NextResponse.json({ error: "Missing webhook delivery ID" }, { status: 400 });

  const accepted = await acceptLinearWebhook({ deliveryId, eventType, workspaceId });
  if (accepted.duplicate) return NextResponse.json({ received: true });
  if (accepted.organizationIds.length === 0 && !workspaceId) {
    await completeLinearWebhook(accepted.eventId);
    return NextResponse.json({ received: true });
  }
  try {
    if (/oauth.*revoked|deauthorized/i.test(`${eventType} ${String(payload.action || "")}`) && workspaceId) {
      await reconcileLinearRevocation(workspaceId);
    } else if (/issue|project/i.test(eventType)) {
      // Every Happy Morse workspace connected to this Linear workspace needs the change, not just the first.
      let failure: unknown;
      for (const organizationId of accepted.organizationIds) {
        try {
          const sync = await requestLinearSync(organizationId);
          if (sync.alreadyQueued) continue;
          try { await enqueueLinearSync({ connectionId: sync.connectionId, organizationId: sync.organizationId, source: "webhook" }); }
          catch (error) { await failLinearSyncDispatch(sync.connectionId, sync.organizationId, error); throw error; }
        } catch (error) { failure ??= error; }
      }
      if (failure) throw failure;
    }
    await completeLinearWebhook(accepted.eventId);
    return NextResponse.json({ received: true });
  } catch (error) {
    await completeLinearWebhook(accepted.eventId, error);
    return NextResponse.json({ error: "Webhook processing could not be queued" }, { status: 500 });
  }
}

export function POST(request: Request) {
  return withAdminDatabase(() => handlePost(request));
}

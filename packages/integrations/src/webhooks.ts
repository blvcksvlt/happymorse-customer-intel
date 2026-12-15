import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDatabase, schema } from "@happymorse/database";

export function webhookFingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function beginIntegrationWebhook(input: {
  provider: string;
  deliveryId: string;
  eventType: string;
  externalWorkspaceId?: string | null;
}) {
  const db = getDatabase();
  const [created] = await db.insert(schema.integrationWebhookEvents).values({
    provider: input.provider,
    deliveryId: input.deliveryId,
    eventType: input.eventType,
    externalWorkspaceId: input.externalWorkspaceId ?? null,
  }).onConflictDoNothing().returning({ id: schema.integrationWebhookEvents.id });
  if (created) return { duplicate: false as const, eventId: created.id };

  const [retried] = await db.update(schema.integrationWebhookEvents).set({
    status: "received",
    error: null,
    processedAt: null,
  }).where(and(
    eq(schema.integrationWebhookEvents.provider, input.provider),
    eq(schema.integrationWebhookEvents.deliveryId, input.deliveryId),
    eq(schema.integrationWebhookEvents.status, "failed"),
  )).returning({ id: schema.integrationWebhookEvents.id });
  return retried ? { duplicate: false as const, eventId: retried.id } : { duplicate: true as const };
}

export async function completeIntegrationWebhook(eventId: string, error?: unknown) {
  await getDatabase().update(schema.integrationWebhookEvents).set({
    status: error ? "failed" : "queued",
    error: error instanceof Error ? error.message.slice(0, 500) : error ? "Webhook processing failed" : null,
    processedAt: new Date(),
  }).where(eq(schema.integrationWebhookEvents.id, eventId));
}

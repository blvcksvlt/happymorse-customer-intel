import { getDatabase, schema } from "@happymorse/database";
import { and, eq, sql } from "drizzle-orm";
import type { IntegrationProvider } from "./oauth";

// One row per item created in an external tool after PM approval. Claiming a row before calling the
// provider means a retried or repeated send reuses what exists instead of creating duplicates.

type PublicationTarget = { organizationId: string; provider: IntegrationProvider; entityType: string; entityId: string };

export type ClaimedPublication =
  | { state: "existing"; id: string; externalId: string; externalKey: string | null; url: string | null; contextItemId: string | null }
  | { state: "claimed"; id: string; previousExternalId: string | null };

export async function listPublications(input: { organizationId: string; entityType: string; entityId: string }) {
  return getDatabase().select().from(schema.externalPublications).where(and(
    eq(schema.externalPublications.organizationId, input.organizationId),
    eq(schema.externalPublications.entityType, input.entityType),
    eq(schema.externalPublications.entityId, input.entityId),
  )).orderBy(schema.externalPublications.createdAt);
}

// replace: true re-creates an item that already exists (used for Notion pages, which are republished whole).
export async function claimPublication(target: PublicationTarget & { itemKey: string; title: string; userId: string; replace?: boolean }): Promise<ClaimedPublication> {
  const db = getDatabase();
  const [inserted] = await db.insert(schema.externalPublications).values({
    organizationId: target.organizationId, provider: target.provider, entityType: target.entityType, entityId: target.entityId,
    itemKey: target.itemKey, title: target.title, createdByUserId: target.userId, status: "creating",
  }).onConflictDoNothing().returning({ id: schema.externalPublications.id });
  if (inserted) return { state: "claimed", id: inserted.id, previousExternalId: null };
  const [existing] = await db.select().from(schema.externalPublications).where(and(
    eq(schema.externalPublications.organizationId, target.organizationId), eq(schema.externalPublications.provider, target.provider),
    eq(schema.externalPublications.entityType, target.entityType), eq(schema.externalPublications.entityId, target.entityId),
    eq(schema.externalPublications.itemKey, target.itemKey),
  )).limit(1);
  if (!existing) throw new Error("This item could not be prepared for sending. Try again.");
  if (existing.status === "created" && existing.externalId && !target.replace) {
    return { state: "existing", id: existing.id, externalId: existing.externalId, externalKey: existing.externalKey, url: existing.url, contextItemId: existing.contextItemId };
  }
  const inFlight = existing.status === "creating" && existing.updatedAt.getTime() > Date.now() - 5 * 60_000;
  if (inFlight) throw new Error("This is already being sent. Wait a moment, then refresh.");
  await db.update(schema.externalPublications).set({ status: "creating", title: target.title, error: null, createdByUserId: target.userId, updatedAt: new Date() })
    .where(eq(schema.externalPublications.id, existing.id));
  return { state: "claimed", id: existing.id, previousExternalId: existing.externalId };
}

export async function completePublication(id: string, values: { externalId: string; externalKey?: string | null; url?: string | null; parentExternalId?: string | null; contextItemId?: string | null; metadata?: Record<string, unknown> }) {
  await getDatabase().update(schema.externalPublications).set({
    status: "created", externalId: values.externalId, externalKey: values.externalKey ?? null, url: values.url ?? null,
    parentExternalId: values.parentExternalId ?? null, contextItemId: values.contextItemId ?? null, error: null,
    metadata: sql`${schema.externalPublications.metadata} || ${JSON.stringify(values.metadata ?? {})}::jsonb`, updatedAt: new Date(),
  }).where(eq(schema.externalPublications.id, id));
}

export async function failPublication(id: string, error: unknown) {
  await getDatabase().update(schema.externalPublications).set({
    status: "failed", error: (error instanceof Error ? error.message : "Sending failed").slice(0, 1_000), updatedAt: new Date(),
  }).where(eq(schema.externalPublications.id, id));
}

// Work created from a problem becomes existing work linked to that problem, so future customer reports
// about it are filed there instead of creating a duplicate problem.
export async function linkWorkToOpportunity(input: { organizationId: string; opportunityId: string; contextItemId: string }) {
  await getDatabase().insert(schema.opportunityProductContext).values({
    organizationId: input.organizationId, opportunityId: input.opportunityId, contextItemId: input.contextItemId, relationship: "delivers",
  }).onConflictDoNothing();
}

export type ExternalStateType = "unstarted" | "started" | "completed" | "canceled" | "deleted";

// Keeps the delivery status of tickets Happy Morse created in step with the tool, so a problem shows
// whether its work is in progress, done, or was cancelled. Called for every issue a sync or webhook sees.
export async function recordExternalIssueState(input: { organizationId: string; provider: IntegrationProvider; externalId: string; name: string; type: ExternalStateType }) {
  await getDatabase().update(schema.externalPublications).set({
    metadata: sql`${schema.externalPublications.metadata} || ${JSON.stringify({ state: { name: input.name, type: input.type }, stateUpdatedAt: new Date().toISOString() })}::jsonb`,
    updatedAt: new Date(),
  }).where(and(
    eq(schema.externalPublications.organizationId, input.organizationId),
    eq(schema.externalPublications.provider, input.provider),
    eq(schema.externalPublications.externalId, input.externalId),
    // Only rows whose state actually changed are rewritten.
    sql`(${schema.externalPublications.metadata}->'state'->>'type') IS DISTINCT FROM ${input.type} OR (${schema.externalPublications.metadata}->'state'->>'name') IS DISTINCT FROM ${input.name}`,
  ));
}

// Linear state types are already unstarted/started/completed/canceled; backlog and triage count as not started.
export function linearStateType(type: string): ExternalStateType {
  const value = type.toLowerCase();
  if (value === "completed") return "completed";
  if (value === "canceled" || value === "cancelled" || value === "duplicate") return "canceled";
  if (value === "started") return "started";
  return "unstarted";
}

// Jira has no cancelled category: cancelled work usually lands in Done under a name like "Won't Do".
export function jiraStateType(statusName: string, categoryKey: string | undefined): ExternalStateType {
  if (/cancel|won'?t|wont|duplicate|reject|declin|obsolete|not (a )?bug|abandon/i.test(statusName)) return "canceled";
  if (categoryKey === "done") return "completed";
  if (categoryKey === "new") return "unstarted";
  return "started";
}

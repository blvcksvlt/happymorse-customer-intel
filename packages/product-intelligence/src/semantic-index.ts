import { createHash } from "node:crypto";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq, inArray, sql } from "drizzle-orm";

export type SemanticIndexStatus = "pending" | "indexed" | "failed";
export type SemanticIndexEntity = "feedback" | "opportunity" | "product_context" | "product_area" | "decision" | "organization_rebuild";

export function semanticContentHash(value: string) {
  return createHash("sha256").update(value.normalize("NFKC").replace(/\s+/g, " ").trim()).digest("hex");
}

export function feedbackPipelineInputHash(input: {
  feedbackText: string;
  notes: string | null;
  source: string;
  occurredAt: Date | string;
  customerName: string;
  company: string;
  customerValue: string | null;
}) {
  return semanticContentHash(JSON.stringify({
    feedbackText: input.feedbackText,
    notes: input.notes,
    source: input.source,
    occurredAt: input.occurredAt instanceof Date ? input.occurredAt.toISOString() : input.occurredAt,
    customerName: input.customerName,
    company: input.company,
    customerValue: input.customerValue,
  }));
}

export function feedbackEmbeddingText(analysis: { underlyingProblem: string; requestedOutcome: string; productArea: string }) {
  return `${analysis.underlyingProblem}\nDesired outcome: ${analysis.requestedOutcome}\nProduct area: ${analysis.productArea}`;
}

export function productContextEmbeddingText(input: {
  type: string;
  title: string;
  description: string;
  status: string;
  productArea?: string | null;
}) {
  return `${input.type}: ${input.title}\n${input.description}\nStatus: ${input.status}${input.productArea ? `\nProduct area: ${input.productArea}` : ""}`;
}

const retiredWorkStatus = /^(cancel+ed|duplicate|won'?t (do|fix)|not planned|obsolete)$/i;

export function productContextRetrievable(input: { status: string; metadata?: Record<string, unknown> | null }) {
  const state = input.metadata?.state as { type?: unknown } | undefined;
  if (typeof state?.type === "string" && ["canceled", "cancelled", "duplicate", "deleted"].includes(state.type.toLowerCase())) return false;
  return !retiredWorkStatus.test(input.status.trim());
}

export function safeSemanticIndexError(error: unknown, phase: "embedding" | "projection" | "dispatch") {
  if (error) console.error(`Semantic indexing ${phase} failed:`, error instanceof Error ? error.message : error);
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : null;
  if (phase === "embedding" && code === "EMBEDDING_NOT_CONFIGURED") {
    return { code, message: "An embedding model is not configured. Canonical data is saved; configure a model and retry semantic indexing." };
  }
  if (phase === "embedding" && code === "EMBEDDING_INCOMPATIBLE") {
    return { code, message: "The configured model cannot create embeddings. Canonical data is saved; choose an embedding model and retry." };
  }
  if (phase === "embedding") return { code: code ?? "EMBEDDING_FAILED", message: "Embedding generation failed. Canonical data is saved; retry semantic indexing." };
  if (phase === "projection") {
    return { code: "SEARCH_INDEX_FAILED", message: "The feedback is saved, but it could not be made searchable. Retry to add it to search." };
  }
  return { code: "INDEX_DISPATCH_FAILED", message: "Canonical data is saved, but semantic indexing could not be queued. Retry indexing." };
}

function postgresErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  if ("code" in error && typeof error.code === "string") return error.code;
  return "cause" in error ? postgresErrorCode(error.cause) : null;
}

function semanticSchemaUnavailable(error: unknown) {
  const unavailable = ["42P01", "42703"].includes(postgresErrorCode(error) ?? "");
  // Missing tables or columns mean a migration was not applied; say so instead of skipping silently.
  if (unavailable) console.error("Semantic index state is unavailable. Run `bun run db:migrate`.", error instanceof Error ? error.message : error);
  return unavailable;
}

export async function listSemanticIndexStates(organizationId: string) {
  try {
    return await getDatabase().select().from(schema.graphProjectionStates)
      .where(eq(schema.graphProjectionStates.organizationId, organizationId));
  } catch (error) {
    if (semanticSchemaUnavailable(error)) return [];
    throw error;
  }
}

export async function querySemanticIndexStates(input: {
  organizationId: string;
  statuses?: SemanticIndexStatus[];
  entityTypes?: SemanticIndexEntity[];
  limit?: number;
}) {
  const filters = [eq(schema.graphProjectionStates.organizationId, input.organizationId)];
  if (input.statuses?.length) filters.push(inArray(schema.graphProjectionStates.status, input.statuses));
  if (input.entityTypes?.length) filters.push(inArray(schema.graphProjectionStates.entityType, input.entityTypes));
  try {
    return await getDatabase().select().from(schema.graphProjectionStates)
      .where(and(...filters))
      .orderBy(schema.graphProjectionStates.updatedAt)
      .limit(Math.min(Math.max(input.limit ?? 500, 1), 5_000));
  } catch (error) {
    if (semanticSchemaUnavailable(error)) return [];
    throw error;
  }
}

export async function getSemanticIndexState(organizationId: string, entityType: SemanticIndexEntity, entityId: string) {
  try {
    const [state] = await getDatabase().select().from(schema.graphProjectionStates).where(and(
      eq(schema.graphProjectionStates.organizationId, organizationId),
      eq(schema.graphProjectionStates.entityType, entityType),
      eq(schema.graphProjectionStates.entityId, entityId),
    )).limit(1);
    return state;
  } catch (error) {
    if (semanticSchemaUnavailable(error)) return undefined;
    throw error;
  }
}

export async function setSemanticIndexState(input: {
  organizationId: string;
  entityType: SemanticIndexEntity;
  entityId: string;
  status: SemanticIndexStatus;
  contentHash?: string | null;
  error?: string | null;
  attempted?: boolean;
}) {
  const now = new Date();
  const pending = input.status === "pending";
  const attempted = pending && input.attempted !== false;
  try {
    await getDatabase().insert(schema.graphProjectionStates).values({
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      contentHash: input.contentHash ?? null,
      status: input.status,
      attemptCount: attempted ? 1 : 0,
      lastError: input.error ?? null,
      lastAttemptedAt: attempted ? now : null,
      lastFailedAt: input.status === "failed" ? now : null,
      indexedAt: input.status === "indexed" ? now : null,
    }).onConflictDoUpdate({
      target: [schema.graphProjectionStates.organizationId, schema.graphProjectionStates.entityType, schema.graphProjectionStates.entityId],
      set: {
        status: input.status,
        contentHash: input.contentHash === undefined ? sql`${schema.graphProjectionStates.contentHash}` : input.contentHash,
        attemptCount: attempted ? sql`${schema.graphProjectionStates.attemptCount} + 1` : sql`${schema.graphProjectionStates.attemptCount}`,
        lastError: input.error ?? null,
        lastAttemptedAt: attempted ? now : sql`${schema.graphProjectionStates.lastAttemptedAt}`,
        lastFailedAt: input.status === "failed" ? now : input.status === "indexed" ? null : sql`${schema.graphProjectionStates.lastFailedAt}`,
        indexedAt: input.status === "indexed" ? now : input.status === "failed" ? null : sql`${schema.graphProjectionStates.indexedAt}`,
        updatedAt: now,
      },
    });
  } catch (error) {
    if (semanticSchemaUnavailable(error)) return;
    throw error;
  }
}

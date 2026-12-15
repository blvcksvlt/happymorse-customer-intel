import { getDatabase, schema } from "@happymorse/database";
import { executeDieEmbedding } from "@happymorse/die";
import { and, eq } from "drizzle-orm";
import type { ProductContextInput } from "./contracts";
import { syncProductContextSemanticState } from "./semantic-store";
import type { ProductActor } from "./mutations";
import { getSemanticIndexState, productContextEmbeddingText, safeSemanticIndexError, semanticContentHash, setSemanticIndexState } from "./semantic-index";

function optionalDate(value: string) {
  if (!value) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid product context date: ${value}`);
  return date;
}

function normalizeSourceValue(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function normalizeSourceBody(value: string) {
  return value.normalize("NFKC").trim();
}

function normalizeProductContextSource(input: ProductContextInput, intakeSource: string) {
  return {
    type: input.type,
    title: normalizeSourceValue(input.title),
    description: normalizeSourceBody(input.description),
    status: normalizeSourceValue(input.status || "active"),
    productAreaName: normalizeSourceValue(input.productAreaName),
    source: normalizeSourceValue(input.source || intakeSource),
    externalId: input.externalId ? normalizeSourceValue(input.externalId) : null,
    url: input.url ? input.url.trim() : null,
    sourceCreatedAt: optionalDate(input.createdDate),
    sourceUpdatedAt: optionalDate(input.updatedDate),
    sourceType: normalizeSourceValue(intakeSource).toLowerCase(),
  };
}

async function findOrCreateArea(name: string, description: string, actor: ProductActor) {
  const normalized = name.trim();
  if (!normalized) return null;
  const db = getDatabase();
  const [existing] = await db.select().from(schema.productAreas).where(and(
    eq(schema.productAreas.organizationId, actor.organizationId),
    eq(schema.productAreas.name, normalized),
  )).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(schema.productAreas).values({
    organizationId: actor.organizationId,
    name: normalized,
    description: description || null,
    createdByUserId: actor.userId,
  }).onConflictDoNothing().returning();
  if (created) return created;
  return (await db.select().from(schema.productAreas).where(and(
    eq(schema.productAreas.organizationId, actor.organizationId),
    eq(schema.productAreas.name, normalized),
  )).limit(1))[0] ?? null;
}

async function ensureProductAreaSemanticPending(area: typeof schema.productAreas.$inferSelect, organizationId: string) {
  const contentHash = semanticContentHash(JSON.stringify({ name: area.name, description: area.description }));
  try {
    const state = await getSemanticIndexState(organizationId, "product_area", area.id);
    if (state?.status !== "indexed" || state.contentHash !== contentHash) {
      await setSemanticIndexState({ organizationId, entityType: "product_area", entityId: area.id, status: "pending", contentHash, attempted: false });
      return true;
    }
  } catch {
    // A status-read failure must not prevent the canonical area from reaching the durable projection workflow.
    return true;
  }
  return false;
}

export async function ingestProductContext(input: ProductContextInput, actor: ProductActor, intakeSource = "manual") {
  const canonical = normalizeProductContextSource(input, intakeSource);
  if (canonical.type === "product_area") {
    const area = await findOrCreateArea(canonical.title, canonical.description, actor);
    if (!area) throw new Error("Product Area could not be saved");
    const shouldIndex = await ensureProductAreaSemanticPending(area, actor.organizationId);
    return { kind: "product_area" as const, areaId: area.id, itemId: null, status: "complete" as const, shouldIndex };
  }
  const area = await findOrCreateArea(canonical.productAreaName, "", actor);
  if (area) await ensureProductAreaSemanticPending(area, actor.organizationId);
  const db = getDatabase();
  const [existing] = canonical.externalId ? await db.select().from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, actor.organizationId),
    eq(schema.productContextItems.source, canonical.source),
    eq(schema.productContextItems.externalId, canonical.externalId),
  )).limit(1) : [];
  const semanticText = productContextEmbeddingText({ ...canonical, productArea: area?.name });
  const previousSemanticText = existing ? productContextEmbeddingText({ ...existing, productArea: area?.name }) : null;
  const semanticChanged = !existing
    || existing.productAreaId !== (area?.id ?? null)
    || semanticContentHash(semanticText) !== semanticContentHash(previousSemanticText ?? "");
  const values = {
    type: canonical.type,
    title: canonical.title,
    description: canonical.description,
    status: canonical.status,
    productAreaId: area?.id ?? null,
    source: canonical.source,
    externalId: canonical.externalId,
    url: canonical.url,
    sourceCreatedAt: canonical.sourceCreatedAt,
    sourceUpdatedAt: canonical.sourceUpdatedAt,
    processingStatus: semanticChanged ? "pending" : existing?.processingStatus ?? "pending",
    processingError: semanticChanged ? null : existing?.processingError ?? null,
    metadata: {
      ...(existing?.metadata ?? {}),
      ingestion: { sourceType: canonical.sourceType, lastIngestedAt: new Date().toISOString() },
    },
    updatedAt: new Date(),
  };
  const [item] = existing
    ? await db.update(schema.productContextItems).set(values).where(eq(schema.productContextItems.id, existing.id)).returning({ id: schema.productContextItems.id })
    : await db.insert(schema.productContextItems).values({
      organizationId: actor.organizationId,
      createdByUserId: actor.userId,
      ...values,
    }).onConflictDoUpdate({
      target: [schema.productContextItems.organizationId, schema.productContextItems.source, schema.productContextItems.externalId],
      set: values,
    }).returning({ id: schema.productContextItems.id });
  if (!semanticChanged) {
    return { kind: "product_context" as const, areaId: area?.id ?? null, itemId: item.id, status: existing?.processingStatus ?? "pending", shouldIndex: false as const };
  }
  try { await setSemanticIndexState({ organizationId: actor.organizationId, entityType: "product_context", entityId: item.id, status: "pending", attempted: false }); } catch { /* Canonical Product Context remains saved. */ }
  return { kind: "product_context" as const, areaId: area?.id ?? null, itemId: item.id, status: "pending" as const, shouldIndex: true as const };
}

export async function importProductContext(inputs: ProductContextInput[], actor: ProductActor) {
  const results = [];
  for (let index = 0; index < inputs.length; index += 1) {
    try {
      results.push({ index, ...await ingestProductContext(inputs[index]!, actor, "csv") });
    } catch (error) {
      results.push({
        index,
        kind: "product_context" as const,
        areaId: null,
        itemId: null,
        status: "failed" as const,
        error: error instanceof Error ? error.message : "This row could not be imported",
      });
    }
  }
  return results;
}

export async function retryProductContextItem(itemId: string, actor: ProductActor) {
  const [item] = await getDatabase().select({ id: schema.productContextItems.id }).from(schema.productContextItems).where(and(
    eq(schema.productContextItems.id, itemId),
    eq(schema.productContextItems.organizationId, actor.organizationId),
  )).limit(1);
  if (!item) throw new Error("Product Context item was not found");
  await getDatabase().update(schema.productContextItems).set({ processingStatus: "pending", processingError: null, updatedAt: new Date() })
    .where(eq(schema.productContextItems.id, itemId));
  try {
    await setSemanticIndexState({ organizationId: actor.organizationId, entityType: "product_context", entityId: itemId, status: "pending", attempted: false });
  } catch { /* Canonical Product Context remains available for retry. */ }
  return { itemId, status: "pending" as const };
}

export async function processProductContextItem(itemId: string, organizationId: string) {
  const db = getDatabase();
  const [record] = await db.select({ item: schema.productContextItems, area: schema.productAreas })
    .from(schema.productContextItems)
    .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
    .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId))).limit(1);
  if (!record) throw new Error("Product Context item was not found");
  const [existing] = await db.select().from(schema.productContextEmbeddings)
    .where(and(eq(schema.productContextEmbeddings.itemId, itemId), eq(schema.productContextEmbeddings.organizationId, organizationId))).limit(1);
  const value = productContextEmbeddingText({ ...record.item, productArea: record.area?.name });
  const contentHash = semanticContentHash(value);
  const state = await getSemanticIndexState(organizationId, "product_context", itemId);
  await db.update(schema.productContextItems).set({ processingStatus: "processing", processingError: null, updatedAt: new Date() })
    .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId)));
  let phase: "embedding" | "projection" = "embedding";
  try {
    await setSemanticIndexState({ organizationId, entityType: "product_context", entityId: itemId, status: "pending", contentHash });
    const result = await executeDieEmbedding({
      value,
      context: { organizationId, entityType: "product_context", entityId: itemId, stage: "product_context.embedding" },
    });
    if (result.reused && existing?.contentHash === contentHash && record.item.processingStatus === "complete" && state?.status === "indexed") {
      await db.update(schema.productContextItems).set({ processingStatus: "complete", processingError: null, updatedAt: new Date() })
        .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId)));
      await setSemanticIndexState({ organizationId, entityType: "product_context", entityId: itemId, status: "indexed", contentHash });
      return { itemId, status: "complete" as const, reused: true };
    }
    await db.insert(schema.productContextEmbeddings).values({
      itemId,
      organizationId,
      modelId: result.model,
      dimensions: result.embedding.length,
      embedding: result.embedding,
      embeddingVector: result.embedding,
      contentHash,
      dieRunId: result.reusedFromRunId ?? result.runId,
    }).onConflictDoUpdate({ target: schema.productContextEmbeddings.itemId, set: {
      modelId: result.model, dimensions: result.embedding.length, embedding: result.embedding, embeddingVector: result.embedding, contentHash,
      dieRunId: result.reusedFromRunId ?? result.runId, updatedAt: new Date(),
    } });
    phase = "projection";
    const projection = await syncProductContextSemanticState({ organizationId, id: record.item.id });
    if (!projection.indexed) {
      await db.update(schema.productContextItems).set({ processingStatus: "pending", processingError: null, updatedAt: new Date() })
        .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId)));
      return { itemId, status: "pending" as const };
    }
    await db.update(schema.productContextItems).set({ processingStatus: "complete", processingError: null, updatedAt: new Date() })
      .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId)));
    return { itemId, status: "complete" as const };
  } catch (error) {
    const safe = safeSemanticIndexError(error, phase);
    await failProductContextItem(itemId, organizationId, error, phase);
    return { itemId, status: "failed" as const, code: safe.code, error: safe.message };
  }
}

// Product Areas have no embedding; they become searchable through the items that belong to them.
export async function indexProductArea(input: { organizationId: string; areaId: string }) {
  await setSemanticIndexState({ organizationId: input.organizationId, entityType: "product_area", entityId: input.areaId, status: "indexed" });
  return { status: "indexed" as const };
}

export async function failProductContextItem(itemId: string, organizationId: string, error: unknown, phase?: "embedding" | "projection" | "dispatch") {
  const detail = safeSemanticIndexError(error, phase ?? "projection").message;
  await getDatabase().update(schema.productContextItems).set({ processingStatus: "failed", processingError: detail, updatedAt: new Date() })
    .where(and(eq(schema.productContextItems.id, itemId), eq(schema.productContextItems.organizationId, organizationId)));
  try { await setSemanticIndexState({ organizationId, entityType: "product_context", entityId: itemId, status: "failed", error: detail }); } catch { /* The canonical Product Context status remains durable. */ }
}

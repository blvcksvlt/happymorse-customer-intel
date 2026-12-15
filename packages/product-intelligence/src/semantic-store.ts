import { getDatabase, schema } from "@happymorse/database";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { productContextRetrievable, semanticContentHash, setSemanticIndexState } from "./semantic-index";

// Similarity search runs in PostgreSQL with pgvector, in the same database as the canonical records,
// so a record is searchable as soon as its embedding is saved and every query is scoped to the
// workspace before ranking.

export type RetrievalCandidate = {
  id: string;
  kind: "feedback" | "opportunity" | "feature" | "work_item" | "known_bug" | "backlog_item" | "roadmap_item" | "existing_work" | "product_strategy" | "product_area" | "decision";
  title: string;
  text: string;
  score: number;
};

function vectorLiteral(embedding: number[]) {
  if (!embedding.length || embedding.some((value) => !Number.isFinite(value))) throw new Error("Invalid embedding");
  return `[${embedding.join(",")}]`;
}

function dimensionsOf(embedding: number[]) {
  const dimensions = embedding.length;
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 16_000) throw new Error("Invalid embedding dimensions");
  return dimensions;
}

type Row = Record<string, unknown>;

export async function searchNearest(input: { table: "feedback" | "opportunity" | "context"; organizationId: string; embedding: number[]; wanted: number; excludeFeedbackId?: string }) {
  const dimensions = dimensionsOf(input.embedding);
  const typed = sql.raw(`vector(${dimensions})`);
  const query = sql`${vectorLiteral(input.embedding)}::${typed}`;
  const db = getDatabase();
  return db.transaction(async (tx) => {
    // Filtered HNSW scans keep searching until enough same-workspace rows are found (pgvector 0.8+).
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    if (input.table === "feedback") {
      const result = await tx.execute(sql`
        SELECT f.id, f.customer_name AS title, coalesce(fa.underlying_problem, f.feedback_text) AS text,
          1 - ((fe.embedding_vector::${typed}) <=> ${query}) AS score
        FROM feedback_embeddings fe
        JOIN feedback f ON f.id = fe.feedback_id
        LEFT JOIN feedback_analyses fa ON fa.feedback_id = f.id
        WHERE fe.organization_id = ${input.organizationId} AND fe.dimensions = ${dimensions}
          AND fe.embedding_vector IS NOT NULL
          AND f.organization_id = ${input.organizationId} AND f.deleted_at IS NULL
          AND f.id <> ${input.excludeFeedbackId ?? "00000000-0000-0000-0000-000000000000"}
        ORDER BY (fe.embedding_vector::${typed}) <=> ${query}
        LIMIT ${input.wanted}`);
      return result.rows as Row[];
    }
    if (input.table === "opportunity") {
      const result = await tx.execute(sql`
        SELECT o.id, o.title, coalesce(o.problem_statement, o.summary) AS text,
          1 - ((oe.embedding_vector::${typed}) <=> ${query}) AS score
        FROM opportunity_embeddings oe
        JOIN opportunities o ON o.id = oe.opportunity_id
        WHERE oe.organization_id = ${input.organizationId} AND oe.dimensions = ${dimensions}
          AND o.organization_id = ${input.organizationId} AND o.merged_into_opportunity_id IS NULL
        ORDER BY (oe.embedding_vector::${typed}) <=> ${query}
        LIMIT ${input.wanted}`);
      return result.rows as Row[];
    }
    const result = await tx.execute(sql`
      SELECT i.id, i.type, i.title, i.description, i.status, i.metadata, a.name AS area,
        1 - ((pe.embedding_vector::${typed}) <=> ${query}) AS score
      FROM product_context_embeddings pe
      JOIN product_context_items i ON i.id = pe.item_id
      LEFT JOIN product_areas a ON a.id = i.product_area_id
      WHERE pe.organization_id = ${input.organizationId} AND pe.dimensions = ${dimensions}
        AND pe.embedding_vector IS NOT NULL AND i.organization_id = ${input.organizationId}
      ORDER BY (pe.embedding_vector::${typed}) <=> ${query}
      LIMIT ${input.wanted * 2}`);
    return result.rows as Row[];
  });
}

function contextText(row: { description: string; status: string; area?: string | null }) {
  return `${row.description} · Status: ${row.status}${row.area ? ` · Product area: ${row.area}` : ""}`;
}

export async function retrieveSemanticContext(input: { organizationId: string; feedbackId: string; embedding: number[]; limit?: number }): Promise<{ available: boolean; candidates: RetrievalCandidate[]; unavailableReason?: "query_failed" }> {
  const limit = Math.min(Math.max(input.limit ?? 6, 1), 20);
  const wanted = limit * 2;
  const db = getDatabase();
  try {
    const [feedbackRows, opportunityRows, contextRows, exclusions] = await Promise.all([
      searchNearest({ table: "feedback", organizationId: input.organizationId, embedding: input.embedding, wanted, excludeFeedbackId: input.feedbackId }),
      searchNearest({ table: "opportunity", organizationId: input.organizationId, embedding: input.embedding, wanted }),
      searchNearest({ table: "context", organizationId: input.organizationId, embedding: input.embedding, wanted }),
      db.select({ opportunityId: schema.groupingExclusions.opportunityId, contextItemId: schema.groupingExclusions.contextItemId })
        .from(schema.groupingExclusions)
        .where(and(eq(schema.groupingExclusions.organizationId, input.organizationId), eq(schema.groupingExclusions.feedbackId, input.feedbackId))),
    ]);
    // A PM correction ("this feedback does not belong there") is never re-proposed.
    const excludedOpportunities = new Set(exclusions.map((row) => row.opportunityId).filter(Boolean));
    const excludedContext = new Set(exclusions.map((row) => row.contextItemId).filter(Boolean));

    const semantic: RetrievalCandidate[] = [
      ...feedbackRows.map((row) => ({ id: String(row.id), kind: "feedback" as const, title: String(row.title), text: String(row.text ?? ""), score: Number(row.score) })),
      ...opportunityRows.filter((row) => !excludedOpportunities.has(String(row.id)))
        .map((row) => ({ id: String(row.id), kind: "opportunity" as const, title: String(row.title), text: String(row.text ?? ""), score: Number(row.score) })),
      ...contextRows
        .filter((row) => !excludedContext.has(String(row.id)) && productContextRetrievable({ status: String(row.status), metadata: row.metadata as Record<string, unknown> }))
        .slice(0, wanted)
        .map((row) => ({
          id: String(row.id), kind: String(row.type) as RetrievalCandidate["kind"], title: String(row.title),
          text: contextText({ description: String(row.description), status: String(row.status), area: row.area as string | null }), score: Number(row.score),
        })),
    ];

    const scoreOf = (kind: RetrievalCandidate["kind"][]) => new Map(semantic.filter((item) => kind.includes(item.kind)).map((item) => [item.id, item.score]));
    const feedbackScores = scoreOf(["feedback"]);
    const opportunityScores = scoreOf(["opportunity"]);
    const contextScores = new Map(semantic.filter((item) => !["feedback", "opportunity"].includes(item.kind)).map((item) => [item.id, item.score]));

    // Records reached through a link inherit the similarity of the record that led to them.
    const connected: RetrievalCandidate[] = [];
    if (feedbackScores.size) {
      const rows = await db.select({ feedbackId: schema.feedbackProductContext.feedbackId, item: schema.productContextItems, area: schema.productAreas.name })
        .from(schema.feedbackProductContext)
        .innerJoin(schema.productContextItems, eq(schema.feedbackProductContext.contextItemId, schema.productContextItems.id))
        .leftJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
        .where(and(eq(schema.feedbackProductContext.organizationId, input.organizationId), inArray(schema.feedbackProductContext.feedbackId, [...feedbackScores.keys()])));
      const best = new Map<string, RetrievalCandidate>();
      for (const row of rows) {
        if (excludedContext.has(row.item.id) || !productContextRetrievable(row.item) || !["feature", "known_bug", "backlog_item", "roadmap_item", "existing_work"].includes(row.item.type)) continue;
        const score = feedbackScores.get(row.feedbackId) ?? 0;
        if ((best.get(row.item.id)?.score ?? -1) < score) {
          best.set(row.item.id, { id: row.item.id, kind: row.item.type as RetrievalCandidate["kind"], title: row.item.title, text: contextText({ ...row.item, area: row.area }), score });
        }
      }
      connected.push(...[...best.values()].sort((left, right) => right.score - left.score).slice(0, limit));
    }
    if (opportunityScores.size) {
      const rows = await db.select({ decision: schema.productDecisions, title: schema.opportunities.title })
        .from(schema.productDecisions)
        .innerJoin(schema.opportunities, eq(schema.productDecisions.opportunityId, schema.opportunities.id))
        .where(and(eq(schema.productDecisions.organizationId, input.organizationId), inArray(schema.productDecisions.opportunityId, [...opportunityScores.keys()])))
        .orderBy(desc(schema.productDecisions.createdAt));
      const latest = new Map<string, (typeof rows)[number]>();
      for (const row of rows) if (!latest.has(row.decision.opportunityId)) latest.set(row.decision.opportunityId, row);
      connected.push(...[...latest.values()].slice(0, limit).map((row) => ({
        id: row.decision.id, kind: "decision" as const, title: row.title, text: row.decision.rationale || row.decision.decision,
        score: opportunityScores.get(row.decision.opportunityId) ?? 0,
      })));
    }
    if (contextScores.size) {
      const rows = await db.select({ itemId: schema.productContextItems.id, area: schema.productAreas })
        .from(schema.productContextItems)
        .innerJoin(schema.productAreas, eq(schema.productContextItems.productAreaId, schema.productAreas.id))
        .where(and(eq(schema.productContextItems.organizationId, input.organizationId), inArray(schema.productContextItems.id, [...contextScores.keys()])));
      const best = new Map<string, RetrievalCandidate>();
      for (const row of rows) {
        const score = contextScores.get(row.itemId) ?? 0;
        if ((best.get(row.area.id)?.score ?? -1) < score) best.set(row.area.id, { id: row.area.id, kind: "product_area", title: row.area.name, text: row.area.description ?? "", score });
      }
      connected.push(...[...best.values()].slice(0, limit));
    }
    return { available: true, candidates: [...semantic, ...connected] };
  } catch (error) {
    console.error("Semantic retrieval failed", error instanceof Error ? error.message : error);
    return { available: false, candidates: [], unavailableReason: "query_failed" };
  }
}

// An Opportunity is represented by the normalized centroid of its evidence, so its vector does not
// drift toward whichever feedback item happened to arrive last.
export function centroid(rows: Array<{ embedding: number[] }>) {
  const first = rows[0];
  if (!first) return null;
  const compatible = rows.filter((row) => row.embedding.length === first.embedding.length);
  const sum = new Array<number>(first.embedding.length).fill(0);
  for (const row of compatible) row.embedding.forEach((value, index) => { sum[index]! += value; });
  const norm = Math.sqrt(sum.reduce((total, value) => total + value * value, 0));
  return norm > 0 ? sum.map((value) => value / norm) : first.embedding;
}

export async function refreshOpportunityEmbedding(organizationId: string, opportunityId: string) {
  const db = getDatabase();
  const rows = await db.select({ embedding: schema.feedbackEmbeddings.embedding, modelId: schema.feedbackEmbeddings.modelId, contentHash: schema.feedbackEmbeddings.contentHash })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.feedback, and(eq(schema.opportunityFeedback.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .innerJoin(schema.feedbackEmbeddings, eq(schema.feedbackEmbeddings.feedbackId, schema.feedback.id))
    .where(and(eq(schema.opportunityFeedback.organizationId, organizationId), eq(schema.opportunityFeedback.opportunityId, opportunityId)))
    .orderBy(desc(schema.feedback.occurredAt));
  const latestModel = rows[0]?.modelId;
  const compatible = rows.filter((row) => row.modelId === latestModel && row.embedding.length === rows[0]!.embedding.length);
  const vector = centroid(compatible);
  if (!vector || !latestModel) {
    await db.delete(schema.opportunityEmbeddings).where(eq(schema.opportunityEmbeddings.opportunityId, opportunityId));
    await setSemanticIndexState({ organizationId, entityType: "opportunity", entityId: opportunityId, status: "pending", error: "No evidence embeddings yet" });
    return { indexed: false as const };
  }
  const contentHash = semanticContentHash(compatible.map((row) => row.contentHash ?? "").sort().join("|"));
  await db.insert(schema.opportunityEmbeddings).values({
    opportunityId, organizationId, modelId: latestModel, dimensions: vector.length, embeddingVector: vector, contentHash,
  }).onConflictDoUpdate({ target: schema.opportunityEmbeddings.opportunityId, set: {
    modelId: latestModel, dimensions: vector.length, embeddingVector: vector, contentHash, updatedAt: new Date(),
  } });
  await setSemanticIndexState({ organizationId, entityType: "opportunity", entityId: opportunityId, status: "indexed", contentHash });
  return { indexed: true as const };
}

// Feedback is searchable once its embedding is stored; feedback that is not product relevant needs none.
export async function syncFeedbackSemanticState(input: { organizationId: string; feedbackId: string }) {
  const db = getDatabase();
  const [record] = await db.select({ productRelevant: schema.feedbackAnalyses.productRelevant, contentHash: schema.feedbackEmbeddings.contentHash, hasVector: sql<boolean>`${schema.feedbackEmbeddings.embeddingVector} IS NOT NULL` })
    .from(schema.feedback)
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.feedbackEmbeddings, eq(schema.feedbackEmbeddings.feedbackId, schema.feedback.id))
    .where(and(eq(schema.feedback.id, input.feedbackId), eq(schema.feedback.organizationId, input.organizationId))).limit(1);
  if (!record) throw new Error("Canonical Feedback record was not found in PostgreSQL");
  const indexed = Boolean(record.hasVector) || record.productRelevant === false;
  await setSemanticIndexState({ organizationId: input.organizationId, entityType: "feedback", entityId: input.feedbackId,
    status: indexed ? "indexed" : "pending", contentHash: record.contentHash ?? null, error: indexed ? null : "Embedding is not available yet" });
  return { projected: indexed, indexed, status: indexed ? "indexed" as const : "pending" as const };
}

export async function syncProductContextSemanticState(input: { organizationId: string; id: string }) {
  const [record] = await getDatabase().select({ contentHash: schema.productContextEmbeddings.contentHash, hasVector: sql<boolean>`${schema.productContextEmbeddings.embeddingVector} IS NOT NULL` })
    .from(schema.productContextEmbeddings)
    .where(and(eq(schema.productContextEmbeddings.itemId, input.id), eq(schema.productContextEmbeddings.organizationId, input.organizationId))).limit(1);
  const indexed = Boolean(record?.hasVector);
  await setSemanticIndexState({ organizationId: input.organizationId, entityType: "product_context", entityId: input.id,
    status: indexed ? "indexed" : "pending", contentHash: record?.contentHash ?? null, error: indexed ? null : "Embedding is not available yet" });
  return { projected: indexed, indexed, status: indexed ? "indexed" as const : "pending" as const };
}

// Recomputes derived search data for a workspace from canonical records (used after bulk corrections).
export async function rebuildWorkspaceSemanticData(organizationId: string) {
  const db = getDatabase();
  await db.execute(sql`UPDATE feedback_embeddings SET embedding_vector = (embedding::text)::vector WHERE organization_id = ${organizationId} AND embedding_vector IS NULL`);
  await db.execute(sql`UPDATE product_context_embeddings SET embedding_vector = (embedding::text)::vector WHERE organization_id = ${organizationId} AND embedding_vector IS NULL`);
  const opportunities = await db.select({ id: schema.opportunities.id }).from(schema.opportunities).where(eq(schema.opportunities.organizationId, organizationId));
  for (const opportunity of opportunities) await refreshOpportunityEmbedding(organizationId, opportunity.id);
  return { opportunities: opportunities.length };
}

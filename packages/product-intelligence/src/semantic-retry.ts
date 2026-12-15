import { getDatabase, schema } from "@happymorse/database";
import { executeDieEmbedding } from "@happymorse/die";
import { and, eq, isNull } from "drizzle-orm";
import { refreshOpportunityEmbedding, syncFeedbackSemanticState } from "./semantic-store";
import { processProductContextItem } from "./product-context";
import {
  feedbackEmbeddingText,
  getSemanticIndexState,
  safeSemanticIndexError,
  semanticContentHash,
  setSemanticIndexState,
} from "./semantic-index";
import type { ProductActor } from "./mutations";

const stoppedMessage = "Processing was stopped for this feedback. Use Retry analysis to resume it before re-indexing.";

export async function prepareFeedbackSemanticRetry(feedbackId: string, actor: ProductActor) {
  const [record] = await getDatabase().select({ analysis: schema.feedbackAnalyses, analysisStatus: schema.feedback.analysisStatus })
    .from(schema.feedback)
    .innerJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .where(and(eq(schema.feedback.id, feedbackId), eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt)))
    .limit(1);
  if (!record) throw new Error("Feedback analysis is not available for semantic indexing.");
  if (record.analysisStatus === "cancelled") throw new Error(stoppedMessage);
  const contentHash = semanticContentHash(feedbackEmbeddingText(record.analysis));
  await setSemanticIndexState({ organizationId: actor.organizationId, entityType: "feedback", entityId: feedbackId, status: "pending", contentHash, attempted: false });
  return { feedbackId, status: "pending" as const };
}

export async function failFeedbackSemanticDispatch(feedbackId: string, organizationId: string) {
  const safe = safeSemanticIndexError(null, "dispatch");
  await setSemanticIndexState({ organizationId, entityType: "feedback", entityId: feedbackId, status: "failed", error: safe.message });
  return safe;
}

export async function processFeedbackSemanticIndex(feedbackId: string, organizationId: string) {
  const db = getDatabase();
  const [record] = await db.select({ feedback: schema.feedback, analysis: schema.feedbackAnalyses })
    .from(schema.feedback)
    .innerJoin(schema.feedbackAnalyses, and(
      eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id),
      eq(schema.feedbackAnalyses.organizationId, organizationId),
    ))
    .where(and(eq(schema.feedback.id, feedbackId), eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt)))
    .limit(1);
  if (!record) return { feedbackId, status: "failed" as const, error: "Canonical feedback analysis is not available for semantic indexing." };
  // Stop Processing blocks future embedding spend, including queued re-index requests.
  if (record.feedback.analysisStatus === "cancelled") return { feedbackId, status: "skipped" as const, error: stoppedMessage };

  const value = feedbackEmbeddingText(record.analysis);
  const contentHash = semanticContentHash(value);
  const state = await getSemanticIndexState(organizationId, "feedback", feedbackId);
  const [existing] = await db.select().from(schema.feedbackEmbeddings).where(and(
    eq(schema.feedbackEmbeddings.feedbackId, feedbackId),
    eq(schema.feedbackEmbeddings.organizationId, organizationId),
  )).limit(1);
  if (state?.status === "indexed" && !record.analysis.productRelevant) {
    return { feedbackId, status: "indexed" as const, reused: true };
  }

  let reusedEmbedding = false;
  if (record.analysis.productRelevant) {
    try {
      const result = await executeDieEmbedding({
          value,
          context: { organizationId, entityType: "feedback", entityId: feedbackId, stage: "feedback.semantic_reindex" },
        });
      reusedEmbedding = result.reused;
      if (result.reused && state?.status === "indexed" && existing?.contentHash === contentHash) {
        return { feedbackId, status: "indexed" as const, reused: true };
      }
      await setSemanticIndexState({ organizationId, entityType: "feedback", entityId: feedbackId, status: "pending", contentHash });
      await db.insert(schema.feedbackEmbeddings).values({
          feedbackId,
          organizationId,
          modelId: result.model,
          dimensions: result.embedding.length,
          embedding: result.embedding,
          embeddingVector: result.embedding,
          contentHash,
          dieRunId: result.reusedFromRunId ?? result.runId,
        }).onConflictDoUpdate({ target: schema.feedbackEmbeddings.feedbackId, set: {
          modelId: result.model,
          dimensions: result.embedding.length,
          embedding: result.embedding,
          embeddingVector: result.embedding,
          contentHash,
          dieRunId: result.reusedFromRunId ?? result.runId,
          updatedAt: new Date(),
        } });
    } catch (error) {
      const safe = safeSemanticIndexError(error, "embedding");
      await setSemanticIndexState({ organizationId, entityType: "feedback", entityId: feedbackId, status: "failed", contentHash, error: safe.message });
      return { feedbackId, status: "failed" as const, code: safe.code, error: safe.message };
    }
  } else {
    await setSemanticIndexState({ organizationId, entityType: "feedback", entityId: feedbackId, status: "pending", contentHash });
  }

  try {
    const projection = await syncFeedbackSemanticState({ organizationId, feedbackId });
    return { feedbackId, status: projection.status, reusedEmbedding };
  } catch (error) {
    const safe = safeSemanticIndexError(error, "projection");
    return { feedbackId, status: "failed" as const, code: safe.code, error: safe.message, reusedEmbedding };
  }
}

export async function processSemanticIndexRetry(input: {
  organizationId: string;
  entityType: "feedback" | "opportunity" | "product_context" | "product_area" | "decision";
  entityId: string;
}) {
  if (input.entityType === "feedback") return processFeedbackSemanticIndex(input.entityId, input.organizationId);
  if (input.entityType === "product_context") return processProductContextItem(input.entityId, input.organizationId);
  if (input.entityType === "opportunity") return refreshOpportunityEmbedding(input.organizationId, input.entityId);
  // Product Areas and decisions have no embeddings of their own; they are always searchable through links.
  return { status: "indexed" as const };
}

import { getDatabase, schema } from "@happymorse/database";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ProductActor } from "./mutations";
import { retryProductContextItem } from "./product-context";
import { prepareFeedbackSemanticRetry } from "./semantic-retry";

// Housekeeping the PM should never have to think about: dismissed cards and automatic retries of work
// that could not finish (usually a model or provider that was not configured at the time).

const systemActor = (organizationId: string): ProductActor => ({ organizationId, userId: "system", name: "Happy Morse" });

export async function dismissDecisionCard(input: { cardId: string; fingerprint: string }, actor: ProductActor) {
  try {
    await getDatabase().insert(schema.decisionCardDismissals).values({
      organizationId: actor.organizationId, cardId: input.cardId, fingerprint: input.fingerprint, dismissedByUserId: actor.userId,
    }).onConflictDoUpdate({
      target: [schema.decisionCardDismissals.organizationId, schema.decisionCardDismissals.cardId],
      set: { fingerprint: input.fingerprint, dismissedByUserId: actor.userId, createdAt: new Date() },
    });
  } catch (error) {
    if (error instanceof Error && /decision_card_dismissals/.test(error.message)) {
      throw new Error("Dismissing needs the latest database migration. Run bun run db:migrate, then try again.");
    }
    throw error;
  }
  return { dismissed: true, cardId: input.cardId };
}

// Undo for a dismissed card: it returns to the decision list immediately.
export async function restoreDecisionCard(input: { cardId: string }, actor: ProductActor) {
  await getDatabase().delete(schema.decisionCardDismissals).where(and(
    eq(schema.decisionCardDismissals.organizationId, actor.organizationId), eq(schema.decisionCardDismissals.cardId, input.cardId),
  ));
  return { restored: true, cardId: input.cardId };
}

export type RetryCandidates = {
  feedback: Array<{ organizationId: string; feedbackId: string }>;
  context: Array<{ organizationId: string; itemId: string }>;
};

// Failed search indexing, retried with exponential backoff (15 min, 30 min, 1 h … capped at 24 h).
export async function processingRetryCandidates(input: { organizationId?: string; respectBackoff: boolean; limit?: number }): Promise<RetryCandidates> {
  const db = getDatabase();
  const limit = input.limit ?? 100;
  const organizationFilter = input.organizationId ? sql`AND s.organization_id = ${input.organizationId}` : sql``;
  const backoff = input.respectBackoff
    ? sql`AND COALESCE(s.last_failed_at, s.updated_at) < now() - LEAST(interval '24 hours', interval '15 minutes' * power(2, LEAST(s.attempt_count, 7)))`
    : sql``;
  const feedback = await db.execute(sql`
    SELECT s.organization_id, s.entity_id FROM graph_projection_states s
    JOIN feedback f ON f.id::text = s.entity_id AND f.deleted_at IS NULL AND f.analysis_status <> 'cancelled'
    JOIN feedback_analyses fa ON fa.feedback_id = f.id AND fa.product_relevant
    WHERE s.entity_type = 'feedback' AND s.status = 'failed' ${organizationFilter} ${backoff}
    LIMIT ${limit}`);
  const contextOrganizationFilter = input.organizationId ? sql`AND p.organization_id = ${input.organizationId}` : sql``;
  const contextBackoff = input.respectBackoff
    ? sql`AND p.updated_at < now() - LEAST(interval '24 hours', interval '15 minutes' * power(2, LEAST(COALESCE(s.attempt_count, 0), 7)))`
    : sql``;
  const context = await db.execute(sql`
    SELECT p.organization_id, p.id FROM product_context_items p
    LEFT JOIN graph_projection_states s ON s.entity_type = 'product_context' AND s.entity_id = p.id::text AND s.organization_id = p.organization_id
    WHERE (p.processing_status = 'failed' OR s.status = 'failed') ${contextOrganizationFilter} ${contextBackoff}
    LIMIT ${limit}`);
  return {
    feedback: feedback.rows.map((row) => ({ organizationId: String(row.organization_id), feedbackId: String(row.entity_id) })),
    context: context.rows.map((row) => ({ organizationId: String(row.organization_id), itemId: String(row.id) })),
  };
}

// Marks candidates pending so the next indexing attempt is visible; the caller dispatches the work.
export async function prepareProcessingRetries(candidates: RetryCandidates) {
  const feedback: RetryCandidates["feedback"] = [];
  const context: RetryCandidates["context"] = [];
  for (const item of candidates.feedback) {
    try { await prepareFeedbackSemanticRetry(item.feedbackId, systemActor(item.organizationId)); feedback.push(item); } catch { /* Skipped; retried next sweep. */ }
  }
  for (const item of candidates.context) {
    try { await retryProductContextItem(item.itemId, systemActor(item.organizationId)); context.push(item); } catch { /* Skipped; retried next sweep. */ }
  }
  return { feedback, context };
}

// A pipeline run whose worker disappeared (a restarted dev server, a lost deployment) stays "processing"
// for ever: nothing retries it, and reanalysis refuses to start while a run looks active. Marking a
// stalled run failed hands it back to the ordinary retry path, where the PM also sees it.
export async function reclaimStalledPipelines(input: { organizationId?: string; stalledMinutes?: number; limit?: number } = {}) {
  const stalledMinutes = input.stalledMinutes ?? 30;
  const organizationFilter = input.organizationId ? sql`AND r.organization_id = ${input.organizationId}` : sql``;
  const rows = await getDatabase().execute(sql`
    UPDATE feedback_pipeline_runs r
    SET status = 'failed', error = 'Analysis stopped before it finished and was restarted automatically.', updated_at = now()
    FROM feedback f
    WHERE f.id = r.feedback_id
      AND f.deleted_at IS NULL
      AND f.analysis_status IN ('pending', 'processing')
      AND r.status IN ('pending', 'processing')
      AND r.updated_at < now() - ${sql.raw(`interval '${Number(stalledMinutes)} minutes'`)}
      ${organizationFilter}
    RETURNING r.organization_id, r.feedback_id`);
  const stalled = rows.rows.map((row) => ({ organizationId: String(row.organization_id), feedbackId: String(row.feedback_id) }));
  const limited = stalled.slice(0, input.limit ?? 50);
  if (limited.length > 0) {
    await getDatabase().update(schema.feedback)
      .set({ analysisStatus: "failed", analysisError: "Analysis stopped before it finished. Happy Morse is retrying it.", updatedAt: new Date() })
      .where(inArray(schema.feedback.id, limited.map((item) => item.feedbackId)));
  }
  return limited;
}

export async function failedAnalysisFeedbackIds(organizationId: string, limit = 100) {
  const rows = await getDatabase().select({ id: schema.feedback.id }).from(schema.feedback)
    .where(and(eq(schema.feedback.organizationId, organizationId), eq(schema.feedback.analysisStatus, "failed"), isNull(schema.feedback.deletedAt)))
    .limit(limit);
  return rows.map((row) => row.id);
}

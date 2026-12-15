import { getDatabase, schema } from "@happymorse/database";
import { executeDieTask, loadPolicies, opportunitySynthesisSchema, policyNumber } from "@happymorse/die";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { refreshOpportunity, type ProductActor } from "./mutations";

// PM corrections to AI grouping. Every correction is recorded, and "this does not belong there" becomes
// an exclusion so neither the pipeline nor clustering proposes the same grouping again.

export type MoveTarget =
  | { type: "opportunity"; id: string }
  | { type: "work"; id: string }
  | { type: "new_opportunity"; title?: string }
  | { type: "none" };

async function pmReviewConfidence() {
  return policyNumber(await loadPolicies(), "inbox.pm_review_confidence");
}

async function requireOpportunities(organizationId: string, ids: string[]) {
  const rows = ids.length ? await getDatabase().select().from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, organizationId), inArray(schema.opportunities.id, ids))) : [];
  if (rows.length !== new Set(ids).size) throw new Error("Some selected Opportunities are unavailable in your workspace");
  if (rows.some((row) => row.mergedIntoOpportunityId)) throw new Error("An Opportunity that was already merged cannot be changed");
  return rows;
}

async function synthesizeFromFeedback(organizationId: string, feedbackIds: string[], title?: string) {
  const db = getDatabase();
  const evidence = await db.select({
    id: schema.feedback.id, feedbackText: schema.feedback.feedbackText, company: schema.feedback.company,
    problem: schema.feedbackAnalyses.underlyingProblem, outcome: schema.feedbackAnalyses.requestedOutcome,
  }).from(schema.feedback)
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .where(and(eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt), inArray(schema.feedback.id, feedbackIds)));
  if (evidence.length !== new Set(feedbackIds).size) throw new Error("Some selected feedback is unavailable in your workspace");
  const execution = await executeDieTask({
    task: "opportunity.synthesis",
    structuredInput: { evidence },
    outputSchema: opportunitySynthesisSchema,
    context: { organizationId, entityType: "feedback_selection", entityId: [...feedbackIds].sort()[0], stage: "pm_correction.synthesis" },
    identityPolicy: { source: "pm_correction", feedbackIds: [...feedbackIds].sort() },
  });
  return { ...execution.output, title: title?.trim() || execution.output.title };
}

export async function moveFeedback(input: {
  feedbackIds: string[];
  fromOpportunityId?: string | null;
  fromContextItemId?: string | null;
  to: MoveTarget;
  reason?: string;
}, actor: ProductActor) {
  const feedbackIds = [...new Set(input.feedbackIds)];
  if (feedbackIds.length === 0) throw new Error("Choose at least one feedback item");
  const db = getDatabase();
  const [feedbackRows, target] = await Promise.all([
    db.select({ id: schema.feedback.id }).from(schema.feedback)
      .where(and(eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt), inArray(schema.feedback.id, feedbackIds))),
    input.to.type === "opportunity" ? requireOpportunities(actor.organizationId, [input.to.id]).then((rows) => rows[0]!)
      : input.to.type === "work" ? db.select().from(schema.productContextItems).where(and(eq(schema.productContextItems.organizationId, actor.organizationId), eq(schema.productContextItems.id, input.to.id))).limit(1).then((rows) => {
        if (!rows[0]) throw new Error("The selected product/work record is unavailable");
        return rows[0];
      }) : Promise.resolve(null),
  ]);
  if (feedbackRows.length !== feedbackIds.length) throw new Error("Some selected feedback is unavailable in your workspace");
  if (input.fromOpportunityId) await requireOpportunities(actor.organizationId, [input.fromOpportunityId]);
  if (input.to.type === "opportunity" && input.to.id === input.fromOpportunityId) throw new Error("Choose a different Opportunity");

  const synthesis = input.to.type === "new_opportunity" ? await synthesizeFromFeedback(actor.organizationId, feedbackIds, input.to.title) : null;
  const reason = input.reason?.trim() || null;
  const touched = new Set<string>(input.fromOpportunityId ? [input.fromOpportunityId] : []);

  const createdId = await db.transaction(async (tx) => {
    const now = new Date();
    if (input.fromOpportunityId) {
      await tx.delete(schema.opportunityFeedback).where(and(
        eq(schema.opportunityFeedback.organizationId, actor.organizationId),
        eq(schema.opportunityFeedback.opportunityId, input.fromOpportunityId),
        inArray(schema.opportunityFeedback.feedbackId, feedbackIds),
      ));
      await tx.insert(schema.groupingExclusions).values(feedbackIds.map((feedbackId) => ({ organizationId: actor.organizationId, feedbackId, opportunityId: input.fromOpportunityId! })))
        .onConflictDoNothing();
    }
    if (input.fromContextItemId) {
      await tx.delete(schema.feedbackProductContext).where(and(
        eq(schema.feedbackProductContext.organizationId, actor.organizationId),
        eq(schema.feedbackProductContext.contextItemId, input.fromContextItemId),
        inArray(schema.feedbackProductContext.feedbackId, feedbackIds),
      ));
      await tx.insert(schema.groupingExclusions).values(feedbackIds.map((feedbackId) => ({ organizationId: actor.organizationId, feedbackId, contextItemId: input.fromContextItemId! })))
        .onConflictDoNothing();
    }

    let targetOpportunityId: string | null = input.to.type === "opportunity" ? input.to.id : null;
    let createdOpportunityId: string | null = null;
    if (input.to.type === "new_opportunity" && synthesis) {
      const [created] = await tx.insert(schema.opportunities).values({
        organizationId: actor.organizationId, title: synthesis.title, problemStatement: synthesis.problemStatement, summary: synthesis.summary,
        status: "emerging", attentionLevel: "medium", origin: input.fromOpportunityId ? "split" : "pm", firstSeenAt: now, lastSeenAt: now,
      }).returning({ id: schema.opportunities.id });
      targetOpportunityId = created!.id;
      createdOpportunityId = created!.id;
    }
    const explanation = reason ?? (input.to.type === "none" ? "Detached by a PM." : "Moved by a PM.");
    if (targetOpportunityId) {
      // A PM explicitly placing feedback overrides any earlier exclusion for that Opportunity.
      await tx.delete(schema.groupingExclusions).where(and(inArray(schema.groupingExclusions.feedbackId, feedbackIds), eq(schema.groupingExclusions.opportunityId, targetOpportunityId)));
      await tx.insert(schema.opportunityFeedback).values(feedbackIds.map((feedbackId) => ({
        organizationId: actor.organizationId, opportunityId: targetOpportunityId!, feedbackId, matchConfidence: 1, matchReason: explanation,
      }))).onConflictDoNothing();
      touched.add(targetOpportunityId);
    }
    if (input.to.type === "work" && target) {
      await tx.delete(schema.groupingExclusions).where(and(inArray(schema.groupingExclusions.feedbackId, feedbackIds), eq(schema.groupingExclusions.contextItemId, input.to.id)));
      await tx.insert(schema.feedbackProductContext).values(feedbackIds.map((feedbackId) => ({
        organizationId: actor.organizationId, feedbackId, contextItemId: target.id, matchConfidence: 1, matchReason: explanation,
      }))).onConflictDoNothing();
    }
    const workType = input.to.type === "work" && target && "type" in target ? (target.type === "feature" ? "feature" : "work_item") : null;
    await tx.update(schema.feedbackAnalyses).set({
      relationshipKind: targetOpportunityId ? "opportunity" : workType ?? "none",
      relationshipTargetId: targetOpportunityId ?? (input.to.type === "work" ? input.to.id : null),
      relationshipConfidence: targetOpportunityId || workType ? 1 : 0,
      relationshipExplanation: explanation,
      updatedAt: now,
    }).where(and(eq(schema.feedbackAnalyses.organizationId, actor.organizationId), inArray(schema.feedbackAnalyses.feedbackId, feedbackIds)));
    await tx.insert(schema.groupingCorrections).values(feedbackIds.map((feedbackId) => ({
      organizationId: actor.organizationId,
      kind: input.to.type === "new_opportunity" ? (input.fromOpportunityId ? "split" : "create") : input.to.type === "none" ? "detach" : "move",
      feedbackId,
      fromOpportunityId: input.fromOpportunityId ?? null,
      toOpportunityId: targetOpportunityId,
      toContextItemId: input.to.type === "work" ? input.to.id : null,
      reason,
      actorUserId: actor.userId,
      actorName: actor.name,
    })));
    return createdOpportunityId;
  });

  const confidence = await pmReviewConfidence();
  for (const opportunityId of touched) await refreshOpportunity(actor.organizationId, opportunityId, confidence);
  return { moved: feedbackIds.length, opportunityId: createdId ?? (input.to.type === "opportunity" ? input.to.id : null) };
}

export async function splitOpportunity(input: { opportunityId: string; feedbackIds: string[]; title?: string; reason?: string }, actor: ProductActor) {
  const db = getDatabase();
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.opportunityFeedback)
    .innerJoin(schema.feedback, and(eq(schema.feedback.id, schema.opportunityFeedback.feedbackId), isNull(schema.feedback.deletedAt)))
    .where(and(eq(schema.opportunityFeedback.organizationId, actor.organizationId), eq(schema.opportunityFeedback.opportunityId, input.opportunityId)));
  if (new Set(input.feedbackIds).size >= count) throw new Error("Leave at least one feedback item in the original Opportunity, or merge instead");
  return moveFeedback({ feedbackIds: input.feedbackIds, fromOpportunityId: input.opportunityId, to: { type: "new_opportunity", title: input.title }, reason: input.reason }, actor);
}

export async function mergeOpportunities(input: { sourceOpportunityIds: string[]; targetOpportunityId: string; reason?: string }, actor: ProductActor) {
  const sourceIds = [...new Set(input.sourceOpportunityIds)].filter((id) => id !== input.targetOpportunityId);
  if (sourceIds.length === 0) throw new Error("Choose at least one other Opportunity to merge");
  await requireOpportunities(actor.organizationId, [input.targetOpportunityId, ...sourceIds]);
  const db = getDatabase();
  const reason = input.reason?.trim() || null;
  await db.transaction(async (tx) => {
    const now = new Date();
    for (const sourceId of sourceIds) {
      const moved = await tx.delete(schema.opportunityFeedback).where(and(eq(schema.opportunityFeedback.organizationId, actor.organizationId), eq(schema.opportunityFeedback.opportunityId, sourceId)))
        .returning();
      if (moved.length) {
        await tx.insert(schema.opportunityFeedback).values(moved.map((link) => ({ ...link, opportunityId: input.targetOpportunityId, matchReason: reason ?? `Merged from another Opportunity. ${link.matchReason}` })))
          .onConflictDoNothing();
        await tx.update(schema.feedbackAnalyses).set({ relationshipKind: "opportunity", relationshipTargetId: input.targetOpportunityId, updatedAt: now })
          .where(and(eq(schema.feedbackAnalyses.organizationId, actor.organizationId), inArray(schema.feedbackAnalyses.feedbackId, moved.map((link) => link.feedbackId))));
      }
      const context = await tx.delete(schema.opportunityProductContext).where(and(eq(schema.opportunityProductContext.organizationId, actor.organizationId), eq(schema.opportunityProductContext.opportunityId, sourceId)))
        .returning();
      if (context.length) {
        await tx.insert(schema.opportunityProductContext).values(context.map((link) => ({ ...link, opportunityId: input.targetOpportunityId }))).onConflictDoNothing();
      }
      await tx.update(schema.artifacts).set({ opportunityId: input.targetOpportunityId, updatedAt: now })
        .where(and(eq(schema.artifacts.organizationId, actor.organizationId), eq(schema.artifacts.opportunityId, sourceId)));
      await tx.update(schema.dieMatchReviews).set({ suggestedOpportunityId: input.targetOpportunityId, updatedAt: now })
        .where(and(eq(schema.dieMatchReviews.organizationId, actor.organizationId), eq(schema.dieMatchReviews.suggestedOpportunityId, sourceId)));
      // Decisions stay attached to the merged Opportunity so Product Memory keeps the original history.
      await tx.update(schema.opportunities).set({ mergedIntoOpportunityId: input.targetOpportunityId, status: "merged", inboxState: false, updatedAt: now })
        .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, sourceId)));
      await tx.insert(schema.groupingCorrections).values({
        organizationId: actor.organizationId, kind: "merge", fromOpportunityId: sourceId, toOpportunityId: input.targetOpportunityId,
        reason, actorUserId: actor.userId, actorName: actor.name,
      });
    }
  });
  const confidence = await pmReviewConfidence();
  for (const id of [input.targetOpportunityId, ...sourceIds]) await refreshOpportunity(actor.organizationId, id, confidence);
  return { merged: sourceIds.length, opportunityId: input.targetOpportunityId };
}

// Critical one-off feedback surfaces in the Inbox until a PM acts on it or dismisses it.
export async function dismissAttentionSignal(feedbackId: string, actor: ProductActor) {
  const [updated] = await getDatabase().update(schema.feedback).set({ attentionDismissedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(schema.feedback.id, feedbackId), eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt)))
    .returning({ id: schema.feedback.id });
  if (!updated) throw new Error("Feedback was not found");
  return { dismissed: true, feedbackId };
}

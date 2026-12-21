import { getDatabase, schema } from "@happymorse/database";
import { revisionAction, revisionProblem } from "./revision-guard";
import type { EvidenceSnapshot } from "@happymorse/database/schema";
import {
  executeDieTask,
  loadPolicies,
  opportunitySynthesisSchema,
  policyNumber,
  recommendationSchema,
  runArtifactGeneration,
  runReconsiderationEvaluation,
} from "@happymorse/die";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { annotateUncitedClaims, artifactContentToMarkdown } from "./artifact-format";
import type { ArtifactCitation } from "@happymorse/database/schema";
import { formatArr, parseArrInput, parseCustomerValue, upsertCustomerAccount } from "./customer-accounts";
import { computeImpact } from "./impact";
import { customerFacingDocuments, noCommitDocuments, documentTeam, type ArtifactType, type FeedbackInput } from "./contracts";
import { refreshOpportunityEmbedding } from "./semantic-store";
import { describePlanning, planningFromMetadata } from "./work-planning";
import { feedbackPipelineInputHash, setSemanticIndexState } from "./semantic-index";

export type ProductActor = {
  organizationId: string;
  userId: string;
  name: string;
};

export async function deleteFeedback(feedbackId: string, actor: ProductActor) {
  await deleteFeedbackBulk([feedbackId], actor);
  return { deleted: true, feedbackId };
}

export async function deleteFeedbackBulk(feedbackIds: string[], actor: ProductActor) {
  const uniqueIds = [...new Set(feedbackIds)];
  const db = getDatabase();
  const linked = await db.transaction(async (tx) => {
    const items = await tx.select().from(schema.feedback).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      isNull(schema.feedback.deletedAt),
      inArray(schema.feedback.id, uniqueIds),
    )).for("update");
    if (items.length !== uniqueIds.length) throw new Error("Some selected feedback is unavailable in your workspace. Refresh the page and try again.");
    const analyzingCount = items.filter((item) => ["pending", "processing"].includes(item.analysisStatus)).length;
    if (analyzingCount > 0) throw new Error(`${analyzingCount === 1 ? "One selected feedback item is" : `${analyzingCount} selected feedback items are`} still being analyzed. Wait for analysis to finish, then delete ${analyzingCount === 1 ? "it" : "them"}.`);
    const links = await tx.select({ id: schema.opportunityFeedback.opportunityId }).from(schema.opportunityFeedback).where(and(
      eq(schema.opportunityFeedback.organizationId, actor.organizationId),
      inArray(schema.opportunityFeedback.feedbackId, uniqueIds),
    ));
    const deletedAt = new Date();
    await tx.update(schema.feedback).set({ deletedAt, updatedAt: deletedAt }).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      isNull(schema.feedback.deletedAt),
      inArray(schema.feedback.id, uniqueIds),
    ));
    return links;
  });
  // Keep immutable decisions, review history and their evidence snapshots intact.
  const pmReviewConfidence = await pmReviewConfidenceThreshold();
  for (const opportunityId of new Set(linked.map((link) => link.id))) await refreshOpportunity(actor.organizationId, opportunityId, pmReviewConfidence, false);
  return { deleted: true, feedbackIds: uniqueIds, deletedCount: uniqueIds.length };
}

export async function restoreFeedbackBulk(feedbackIds: string[], actor: ProductActor) {
  const uniqueIds = [...new Set(feedbackIds)];
  const db = getDatabase();
  const linked = await db.transaction(async (tx) => {
    const items = await tx.select({ id: schema.feedback.id }).from(schema.feedback).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      inArray(schema.feedback.id, uniqueIds),
    )).for("update");
    if (items.length !== uniqueIds.length) throw new Error("Some deleted feedback could not be restored in this workspace.");
    const links = await tx.select({ id: schema.opportunityFeedback.opportunityId }).from(schema.opportunityFeedback).where(and(
      eq(schema.opportunityFeedback.organizationId, actor.organizationId),
      inArray(schema.opportunityFeedback.feedbackId, uniqueIds),
    ));
    const restoredAt = new Date();
    await tx.update(schema.feedback).set({ deletedAt: null, updatedAt: restoredAt }).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      inArray(schema.feedback.id, uniqueIds),
    ));
    return links;
  });
  const pmReviewConfidence = await pmReviewConfidenceThreshold();
  for (const opportunityId of new Set(linked.map((link) => link.id))) await refreshOpportunity(actor.organizationId, opportunityId, pmReviewConfidence, false);
  return { restored: true, feedbackIds: uniqueIds, restoredCount: uniqueIds.length };
}

async function pmReviewConfidenceThreshold() {
  // The registry supplies the value; the clamp keeps a stored override inside the usable range.
  return Math.min(Math.max(policyNumber(await loadPolicies(), "inbox.pm_review_confidence"), 0), 1);
}

// Stopping must also cover feedback that is paused for PM review; otherwise resolving that review
// later would still create Opportunities and downstream writes.
const stoppableRunStatuses = ["pending", "processing", "needs_review", "review_resolved", "resuming"];

export async function stopFeedbackProcessing(feedbackIds: string[], actor: ProductActor) {
  const uniqueIds = [...new Set(feedbackIds)];
  const db = getDatabase();
  return db.transaction(async (tx) => {
    const runs = await tx.select({
      id: schema.feedbackPipelineRuns.id,
      feedbackId: schema.feedbackPipelineRuns.feedbackId,
      context: schema.feedbackPipelineRuns.context,
    }).from(schema.feedbackPipelineRuns).where(and(
      eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
      inArray(schema.feedbackPipelineRuns.feedbackId, uniqueIds),
      inArray(schema.feedbackPipelineRuns.status, stoppableRunStatuses),
    )).orderBy(schema.feedbackPipelineRuns.id).for("update");
    const items = await tx.select({ id: schema.feedback.id, analysisStatus: schema.feedback.analysisStatus }).from(schema.feedback).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      isNull(schema.feedback.deletedAt),
      inArray(schema.feedback.id, uniqueIds),
    )).orderBy(schema.feedback.id).for("update");
    if (items.length !== uniqueIds.length) throw new Error("Some selected feedback is unavailable in your workspace. Refresh the page and try again.");
    const activeRunFeedbackIds = new Set(runs.map((run) => run.feedbackId));
    const activeIds = items.filter((item) => (
      ["pending", "processing", "needs_review"].includes(item.analysisStatus) || activeRunFeedbackIds.has(item.id)
    )).map((item) => item.id);
    if (activeIds.length === 0) return { stopped: true, feedbackIds: [], stoppedCount: 0 };
    const stoppedAt = new Date();
    const cancellation = {
      outcome: "BLOCK" as const,
      reasonCodes: ["PIPELINE_CANCELLED"],
      initiatedByUserId: actor.userId,
      initiatedByName: actor.name,
      source: "user_stop_processing",
      cancelledAt: stoppedAt.toISOString(),
    };
    for (const run of runs.filter((item) => activeIds.includes(item.feedbackId))) {
      await tx.update(schema.feedbackPipelineRuns).set({
        status: "cancelled",
        currentStage: "cancelled",
        completedAt: stoppedAt,
        error: null,
        context: { ...run.context, cancellation, cancellation_policy: cancellation },
        updatedAt: stoppedAt,
      }).where(and(
        eq(schema.feedbackPipelineRuns.id, run.id),
        inArray(schema.feedbackPipelineRuns.status, stoppableRunStatuses),
      ));
    }
    if (runs.length > 0) {
      await tx.update(schema.dieMatchReviews).set({ status: "cancelled", updatedAt: stoppedAt }).where(and(
        eq(schema.dieMatchReviews.organizationId, actor.organizationId),
        inArray(schema.dieMatchReviews.workflowId, runs.map((run) => run.id)),
        inArray(schema.dieMatchReviews.status, ["pending", "resolving"]),
      ));
    }
    await tx.update(schema.feedback).set({ analysisStatus: "cancelled", analysisError: null, updatedAt: stoppedAt }).where(and(
      eq(schema.feedback.organizationId, actor.organizationId),
      isNull(schema.feedback.deletedAt),
      inArray(schema.feedback.id, activeIds),
    ));
    return { stopped: true, feedbackIds: activeIds, stoppedCount: activeIds.length };
  });
}

function parseFeedbackDate(value: string) {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid feedback date: ${value}`);
  return date;
}

function normalizeSourceValue(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function normalizeSourceBody(value: string) {
  return value.normalize("NFKC").trim();
}

function normalizeFeedbackSource(input: FeedbackInput, actor: ProductActor, intakeMethod: string) {
  return {
    organizationId: actor.organizationId,
    feedbackText: normalizeSourceBody(input.feedbackText),
    customerName: normalizeSourceValue(input.customerName),
    company: normalizeSourceValue(input.company),
    source: normalizeSourceValue(input.source || intakeMethod),
    occurredAt: parseFeedbackDate(input.date),
    customerValue: input.customerValue ? normalizeSourceValue(input.customerValue) : null,
    notes: input.notes ? normalizeSourceBody(input.notes) : null,
    intakeMethod: normalizeSourceValue(intakeMethod).toLowerCase(),
    externalSourceId: input.externalSourceId ? normalizeSourceValue(input.externalSourceId) : null,
    createdByUserId: actor.userId,
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown analysis error";
}

export async function getOpportunityEvidence(organizationId: string, opportunityId: string) {
  const db = getDatabase();
  return db
    .select({
      id: schema.feedback.id,
      feedbackText: schema.feedback.feedbackText,
      customerName: schema.feedback.customerName,
      company: schema.feedback.company,
      source: schema.feedback.source,
      occurredAt: schema.feedback.occurredAt,
      customerValue: schema.feedback.customerValue,
      accountId: schema.feedback.accountId,
      arr: schema.customerAccounts.arr,
      currency: schema.customerAccounts.currency,
      segment: schema.customerAccounts.segment,
      plan: schema.customerAccounts.plan,
      underlyingProblem: schema.feedbackAnalyses.underlyingProblem,
      requestedOutcome: schema.feedbackAnalyses.requestedOutcome,
      productArea: schema.feedbackAnalyses.productArea,
      severity: schema.feedbackAnalyses.severity,
      urgency: schema.feedbackAnalyses.urgency,
      pmExplanation: schema.feedbackAnalyses.pmExplanation,
      confidence: schema.feedbackAnalyses.confidence,
    })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.feedback, and(eq(schema.opportunityFeedback.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.customerAccounts, eq(schema.customerAccounts.id, schema.feedback.accountId))
    .where(and(
      eq(schema.opportunityFeedback.organizationId, organizationId),
      eq(schema.opportunityFeedback.opportunityId, opportunityId),
    ))
    .orderBy(schema.feedback.occurredAt);
}

export async function refreshOpportunity(organizationId: string, opportunityId: string, pmReviewConfidence = 0.7, reconsider = true) {
  const db = getDatabase();
  const [opportunity] = await db
    .select()
    .from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, organizationId), eq(schema.opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) return;
  const evidence = await getOpportunityEvidence(organizationId, opportunityId);
  if (evidence.length === 0 || opportunity.mergedIntoOpportunityId) {
    await db.update(schema.opportunities).set({
      inboxState: false, attentionLevel: "low", surfacedReason: null, impactScore: 0, totalArr: 0, accountCount: 0, feedbackCount: 0, updatedAt: new Date(),
    }).where(and(eq(schema.opportunities.organizationId, organizationId), eq(schema.opportunities.id, opportunityId)));
    await refreshOpportunityEmbedding(organizationId, opportunityId);
    return;
  }

  const policies = await loadPolicies();
  const minimumImpact = policyNumber(policies, "inbox.minimum_impact_score");
  const impact = computeImpact(evidence.map((item) => ({
    occurredAt: item.occurredAt, company: item.company, accountId: item.accountId, arr: item.arr, currency: item.currency,
    segment: item.segment, severity: item.severity, urgency: item.urgency,
  })));
  const confidentEvidence = evidence.some((item) => (item.confidence ?? 0) >= pmReviewConfidence);
  // Surfacing is ranked rather than binary: an Opportunity enters the Inbox when its impact score clears
  // the policy threshold, it is growing, or it contains critical evidence.
  const deservesAttention = confidentEvidence && (impact.score >= minimumImpact || impact.trend === "growing" || impact.attentionLevel === "critical");
  const isDecided = ["accepted", "rejected", "deferred"].includes(opportunity.status);
  const isRevisit = opportunity.status === "reconsider";

  await db
    .update(schema.opportunities)
    .set({
      attentionLevel: impact.attentionLevel,
      impactScore: impact.score,
      impactFactors: impact.factors,
      trend: impact.trend,
      totalArr: impact.totalArr,
      accountCount: impact.accountCount,
      feedbackCount: impact.feedbackCount,
      inboxState: isRevisit ? true : isDecided ? false : deservesAttention,
      surfacedReason: isDecided || isRevisit ? opportunity.surfacedReason : deservesAttention ? impact.factors.explanation.join(" · ") : null,
      status: isDecided || isRevisit ? opportunity.status : deservesAttention ? "needs_review" : "emerging",
      firstSeenAt: new Date(Math.min(...evidence.map((item) => item.occurredAt.getTime()))),
      lastSeenAt: new Date(Math.max(...evidence.map((item) => item.occurredAt.getTime()))),
      updatedAt: new Date(),
    })
    .where(and(eq(schema.opportunities.organizationId, organizationId), eq(schema.opportunities.id, opportunityId)));

  if (reconsider) await evaluateReconsideration(organizationId, opportunityId, evidence);
  await refreshOpportunityEmbedding(organizationId, opportunityId);
}

async function evaluateReconsideration(
  organizationId: string,
  opportunityId: string,
  suppliedEvidence?: Awaited<ReturnType<typeof getOpportunityEvidence>>,
) {
  const db = getDatabase();
  const evidence = suppliedEvidence ?? await getOpportunityEvidence(organizationId, opportunityId);
  const [decision] = await db
    .select()
    .from(schema.productDecisions)
    .where(and(
      eq(schema.productDecisions.organizationId, organizationId),
      eq(schema.productDecisions.opportunityId, opportunityId),
    ))
    .orderBy(desc(schema.productDecisions.createdAt))
    .limit(1);

  if (!decision || decision.needsReview || !["rejected", "deferred"].includes(decision.decision)) return;

  const accounts = new Set(evidence.map((item) => item.company.trim().toLowerCase()).filter(Boolean));
  const enterpriseAccounts = new Set(
    evidence
      .filter((item) => item.segment?.toLowerCase().includes("enterprise") || item.customerValue?.toLowerCase().includes("enterprise"))
      .map((item) => item.company.trim().toLowerCase())
      .filter(Boolean),
  );

  let reviewReason: string | null = null;
  if (decision.reconsiderationType === "customer_count" && decision.reconsiderationThreshold && accounts.size >= decision.reconsiderationThreshold) {
    reviewReason = `${accounts.size} affected accounts now meet the reconsideration threshold of ${decision.reconsiderationThreshold}.`;
  }
  if (decision.reconsiderationType === "enterprise_count" && decision.reconsiderationThreshold && enterpriseAccounts.size >= decision.reconsiderationThreshold) {
    reviewReason = `${enterpriseAccounts.size} explicitly identified enterprise accounts now meet the reconsideration threshold of ${decision.reconsiderationThreshold}.`;
  }
  if (decision.reconsiderationType === "date" && decision.reconsiderationDate && decision.reconsiderationDate <= new Date()) {
    reviewReason = `The reconsideration date of ${decision.reconsiderationDate.toLocaleDateString()} has arrived.`;
  }
  if (
    decision.reconsiderationType === "free_text" &&
    decision.reconsiderationCondition &&
    evidence.some((item) => item.occurredAt > decision.createdAt)
  ) {
    try {
      const policies = await loadPolicies();
      const confidenceThreshold = Math.min(Math.max(policyNumber(policies, "inbox.pm_review_confidence"), 0), 1);
      const newEvidence = evidence.filter((item) => item.occurredAt > decision.createdAt);
      const execution = await runReconsiderationEvaluation({
          condition: decision.reconsiderationCondition,
          decisionDate: decision.createdAt.toISOString(),
          newEvidence: newEvidence.map((item) => ({
            company: item.company,
            feedback: item.feedbackText,
            customerValue: item.customerValue,
            occurredAt: item.occurredAt.toISOString(),
          })),
        }, { organizationId, entityType: "product_decision", entityId: decision.id }, {
          reconsiderationType: "free_text",
          confidenceThreshold,
          newEvidenceCount: newEvidence.length,
        });
      if (execution.output.satisfied && execution.output.confidence >= confidenceThreshold) {
        reviewReason = execution.output.explanation;
      }
    } catch {
      // A failed evaluation leaves the immutable decision unchanged and can be retried on the next read.
    }
  }
  if (!reviewReason) return;

  await db.transaction(async (tx) => {
    await tx
      .update(schema.productDecisions)
      .set({ needsReview: true, reviewReason })
      .where(eq(schema.productDecisions.id, decision.id));
    await tx
      .update(schema.opportunities)
      .set({
        status: "reconsider",
        inboxState: true,
        attentionLevel: "high",
        surfacedReason: reviewReason,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.opportunities.organizationId, organizationId), eq(schema.opportunities.id, opportunityId)));
  });
}

export async function ingestFeedback(input: FeedbackInput, actor: ProductActor, intakeMethod = "manual") {
  const db = getDatabase();
  const canonical = normalizeFeedbackSource(input, actor, intakeMethod);
  const result = await db.transaction(async (tx) => {
    if (canonical.externalSourceId) {
      const sourceIdentity = `${canonical.organizationId}:${canonical.source.toLocaleLowerCase()}:${canonical.externalSourceId}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sourceIdentity}))`);
    }
    const [existing] = canonical.externalSourceId ? await tx.select().from(schema.feedback).where(and(
      eq(schema.feedback.organizationId, canonical.organizationId),
      sql`lower(${schema.feedback.source}) = lower(${canonical.source})`,
      eq(schema.feedback.externalSourceId, canonical.externalSourceId),
      isNull(schema.feedback.deletedAt),
    )).orderBy(desc(schema.feedback.updatedAt)).for("update").limit(1) : [];
    // Account details (ARR, segment, plan) are refreshed even when the feedback text is unchanged.
    const valueDetails = parseCustomerValue(canonical.customerValue);
    const accountId = await upsertCustomerAccount(tx, {
      organizationId: actor.organizationId,
      name: canonical.company,
      arr: parseArrInput(input.arr) ?? valueDetails.arr,
      currency: valueDetails.currency,
      segment: input.segment?.trim() || valueDetails.segment,
      plan: input.plan?.trim() || null,
      source: intakeMethod,
    });
    if (existing && feedbackPipelineInputHash(existing) === feedbackPipelineInputHash(canonical)) {
      const [workflow] = await tx.select({ id: schema.feedbackPipelineRuns.id }).from(schema.feedbackPipelineRuns)
        .where(and(eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId), eq(schema.feedbackPipelineRuns.feedbackId, existing.id)))
        .orderBy(desc(schema.feedbackPipelineRuns.createdAt)).limit(1);
      if (workflow) return { feedbackId: existing.id, workflowId: workflow.id, status: existing.analysisStatus, shouldEnqueue: false as const };
    }
    if (existing) {
      const activeRuns = await tx.select({ id: schema.feedbackPipelineRuns.id, context: schema.feedbackPipelineRuns.context })
        .from(schema.feedbackPipelineRuns).where(and(
          eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
          eq(schema.feedbackPipelineRuns.feedbackId, existing.id),
          inArray(schema.feedbackPipelineRuns.status, ["pending", "processing", "needs_review", "review_resolved", "resuming"]),
        )).for("update");
      const supersededAt = new Date();
      for (const run of activeRuns) {
        const cancellation = {
          outcome: "BLOCK" as const,
          reasonCodes: ["SOURCE_INPUT_CHANGED"],
          initiatedByUserId: actor.userId,
          initiatedByName: actor.name,
          source: "canonical_source_update",
          cancelledAt: supersededAt.toISOString(),
        };
        await tx.update(schema.feedbackPipelineRuns).set({
          status: "cancelled",
          currentStage: "superseded_by_source_update",
          completedAt: supersededAt,
          context: { ...run.context, cancellation, cancellation_policy: cancellation },
          updatedAt: supersededAt,
        }).where(eq(schema.feedbackPipelineRuns.id, run.id));
      }
      if (activeRuns.length > 0) {
        await tx.update(schema.dieMatchReviews).set({ status: "cancelled", updatedAt: supersededAt }).where(and(
          eq(schema.dieMatchReviews.organizationId, actor.organizationId),
          inArray(schema.dieMatchReviews.workflowId, activeRuns.map((run) => run.id)),
          inArray(schema.dieMatchReviews.status, ["pending", "resolving"]),
        ));
      }
    }
    let staleOpportunityIds: string[] = [];
    if (existing) {
      // The feedback text changed, so earlier relationships no longer describe it. Decision evidence
      // snapshots keep the historical record; the new pipeline run re-establishes current links.
      const removed = await tx.delete(schema.opportunityFeedback).where(and(
        eq(schema.opportunityFeedback.organizationId, actor.organizationId),
        eq(schema.opportunityFeedback.feedbackId, existing.id),
      )).returning({ opportunityId: schema.opportunityFeedback.opportunityId });
      staleOpportunityIds = [...new Set(removed.map((row) => row.opportunityId))];
      await tx.delete(schema.feedbackProductContext).where(and(
        eq(schema.feedbackProductContext.organizationId, actor.organizationId),
        eq(schema.feedbackProductContext.feedbackId, existing.id),
      ));
    }
    const [created] = existing
      ? await tx.update(schema.feedback).set({ ...canonical, accountId, analysisStatus: "pending", analysisError: null, updatedAt: new Date() })
        .where(eq(schema.feedback.id, existing.id)).returning({ id: schema.feedback.id })
      : await tx.insert(schema.feedback).values({ ...canonical, accountId }).returning({ id: schema.feedback.id });
    const [workflow] = await tx.insert(schema.feedbackPipelineRuns).values({
      organizationId: actor.organizationId,
      feedbackId: created.id,
      status: "pending",
      currentStage: "queued",
    }).returning({ id: schema.feedbackPipelineRuns.id });
    return { feedbackId: created.id, workflowId: workflow.id, status: "pending" as const, shouldEnqueue: true as const, staleOpportunityIds };
  });
  if (!result.shouldEnqueue) return result;
  if (result.staleOpportunityIds.length > 0) {
    const pmReviewConfidence = await pmReviewConfidenceThreshold();
    for (const opportunityId of result.staleOpportunityIds) {
      try { await refreshOpportunity(actor.organizationId, opportunityId, pmReviewConfidence, false); } catch { /* The next pipeline refresh recomputes it. */ }
    }
  }
  try { await setSemanticIndexState({ organizationId: actor.organizationId, entityType: "feedback", entityId: result.feedbackId, status: "pending", attempted: false }); } catch { /* Canonical feedback remains saved. */ }
  return result;
}

export async function reanalyzeFeedback(feedbackId: string, actor: ProductActor) {
  const db = getDatabase();
  const result = await db.transaction(async (tx) => {
    const [item] = await tx.select({ id: schema.feedback.id }).from(schema.feedback)
      .where(and(and(eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt)), eq(schema.feedback.id, feedbackId)))
      .for("update").limit(1);
    if (!item) throw new Error("Feedback was not found");
    const [latest] = await tx.select().from(schema.feedbackPipelineRuns).where(and(
      eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
      eq(schema.feedbackPipelineRuns.feedbackId, feedbackId),
    )).orderBy(desc(schema.feedbackPipelineRuns.createdAt)).limit(1);
    const latestContext = (latest?.context ?? {}) as Record<string, unknown>;
    const resolution = latestContext.human_review_resolution as { reviewId?: string } | undefined;
    // A PM review decision is already saved: resume its continuation instead of re-running analysis
    // and asking the PM to review the same match again.
    if (latest && resolution?.reviewId && ["review_resolved", "resuming", "failed"].includes(latest.status)) {
      await tx.update(schema.feedback).set({ analysisStatus: "processing", analysisError: null, updatedAt: new Date() })
        .where(eq(schema.feedback.id, item.id));
      return { mode: "continuation" as const, feedbackId: item.id, workflowId: latest.id, reviewId: resolution.reviewId, status: "processing" as const };
    }
    const [active] = await tx.select({ id: schema.feedbackPipelineRuns.id }).from(schema.feedbackPipelineRuns).where(and(
      eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
      eq(schema.feedbackPipelineRuns.feedbackId, feedbackId),
      inArray(schema.feedbackPipelineRuns.status, ["pending", "processing", "needs_review", "review_resolved", "resuming"]),
    )).limit(1);
    if (active) throw new Error("This feedback already has an active analysis or review workflow");
    await tx.update(schema.feedback).set({ analysisStatus: "pending", analysisError: null, updatedAt: new Date() })
      .where(eq(schema.feedback.id, item.id));
    const [workflow] = await tx.insert(schema.feedbackPipelineRuns).values({
      organizationId: actor.organizationId, feedbackId: item.id, status: "pending", currentStage: "queued",
    }).returning({ id: schema.feedbackPipelineRuns.id });
    return { mode: "pipeline" as const, feedbackId: item.id, workflowId: workflow.id, status: "pending" as const };
  });
  return result;
}

export async function importFeedback(inputs: FeedbackInput[], actor: ProductActor) {
  const results: Array<{ index: number; rejected: true; status: "failed"; error: string } | ({ index: number; rejected: false } & Awaited<ReturnType<typeof ingestFeedback>>)> = [];
  const seenSourceIds = new Map<string, number>();
  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index]!;
    // An External source ID identifies one feedback record. Two rows in the same file sharing one
    // would silently overwrite each other, so the later row is rejected instead.
    const externalId = input.externalSourceId ? normalizeSourceValue(input.externalSourceId) : "";
    if (externalId) {
      const identity = `${normalizeSourceValue(input.source || "csv").toLocaleLowerCase()}:${externalId}`;
      const firstRow = seenSourceIds.get(identity);
      if (firstRow !== undefined) {
        results.push({ index, rejected: true, status: "failed", error: `Same External source ID “${externalId}” as row ${firstRow + 2}. Map a unique ID column, or leave External source ID unmapped.` });
        continue;
      }
      seenSourceIds.set(identity, index);
    }
    try {
      results.push({ index, rejected: false, ...await ingestFeedback(input, actor, "csv") });
    } catch (error) {
      results.push({ index, rejected: true, status: "failed", error: errorMessage(error) });
    }
  }
  return results;
}

// Re-runs matching for a review that was only created because semantic retrieval was unavailable.
// Analysis and embedding results are reused from their stored DIE runs, so no AI cost is repeated.
export async function retryMatchReview(reviewId: string, actor: ProductActor) {
  const db = getDatabase();
  const result = await db.transaction(async (tx) => {
    const [record] = await tx.select({ review: schema.dieMatchReviews, workflow: schema.feedbackPipelineRuns })
      .from(schema.dieMatchReviews)
      .innerJoin(schema.feedbackPipelineRuns, eq(schema.dieMatchReviews.workflowId, schema.feedbackPipelineRuns.id))
      .where(and(eq(schema.dieMatchReviews.id, reviewId), eq(schema.dieMatchReviews.organizationId, actor.organizationId)))
      .for("update").limit(1);
    if (!record) throw new Error("DIE match review was not found");
    if (record.review.status !== "pending" || record.workflow.status !== "needs_review") throw new Error("This review is no longer waiting for a decision");
    const retrieval = (record.workflow.context as Record<string, unknown>).retrieval as { semanticAvailable?: boolean } | undefined;
    if (retrieval?.semanticAvailable !== false) throw new Error("Matching already ran for this review; resolve it instead");
    const now = new Date();
    await tx.update(schema.dieMatchReviews).set({ status: "stale", updatedAt: now }).where(eq(schema.dieMatchReviews.id, reviewId));
    await tx.update(schema.feedbackPipelineRuns).set({
      status: "cancelled", currentStage: "superseded_by_matching_retry", completedAt: now, updatedAt: now,
    }).where(eq(schema.feedbackPipelineRuns.id, record.workflow.id));
    await tx.update(schema.feedback).set({ analysisStatus: "pending", analysisError: null, updatedAt: now })
      .where(and(eq(schema.feedback.id, record.review.feedbackId), eq(schema.feedback.organizationId, actor.organizationId)));
    const [workflow] = await tx.insert(schema.feedbackPipelineRuns).values({
      organizationId: actor.organizationId, feedbackId: record.review.feedbackId, status: "pending", currentStage: "queued",
      context: { previousWorkflowId: record.workflow.id, retriedReviewId: reviewId },
    }).returning({ id: schema.feedbackPipelineRuns.id });
    return { feedbackId: record.review.feedbackId, workflowId: workflow.id, status: "pending" as const };
  });
  return result;
}

export type MatchReviewResolution = "same_problem" | "different_problem" | "create_new_opportunity" | "attach_existing" | "ignore";

export async function resolveMatchReview(input: {
  reviewId: string;
  resolution: MatchReviewResolution;
  rationale?: string;
  targetType?: "opportunity" | "product_context";
  targetId?: string;
}, actor: ProductActor) {
  const db = getDatabase();
  const [record] = await db.select({
    review: schema.dieMatchReviews,
    workflow: schema.feedbackPipelineRuns,
    feedback: schema.feedback,
    analysis: schema.feedbackAnalyses,
  }).from(schema.dieMatchReviews)
    .innerJoin(schema.feedbackPipelineRuns, eq(schema.dieMatchReviews.workflowId, schema.feedbackPipelineRuns.id))
    .innerJoin(schema.feedback, and(eq(schema.dieMatchReviews.feedbackId, schema.feedback.id), isNull(schema.feedback.deletedAt)))
    .innerJoin(schema.feedbackAnalyses, eq(schema.dieMatchReviews.feedbackId, schema.feedbackAnalyses.feedbackId))
    .where(and(
      eq(schema.dieMatchReviews.id, input.reviewId),
      eq(schema.dieMatchReviews.organizationId, actor.organizationId),
      eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
    )).limit(1);
  if (!record) throw new Error("DIE match review was not found");
  if (record.review.status === "resolved") {
    return {
      reviewId: record.review.id,
      workflowId: record.workflow.id,
      feedbackId: record.feedback.id,
      opportunityId: record.review.resolvedOpportunityId,
      productContextItemId: record.review.resolvedContextItemId,
      resolution: record.review.resolution,
      status: "resolved" as const,
    };
  }
  if (record.review.status !== "pending") throw new Error("This DIE match review is already being resolved");
  if (record.workflow.status !== "needs_review") throw new Error("This feedback workflow is not waiting at a human review checkpoint");
  const workflowContext = record.workflow.context as Record<string, unknown>;
  const checkpoint = workflowContext.human_review_checkpoint as { sourceInputHash?: string } | undefined;
  const currentSourceInputHash = feedbackPipelineInputHash(record.feedback);
  if (checkpoint?.sourceInputHash && checkpoint.sourceInputHash !== currentSourceInputHash) {
    const staleAt = new Date();
    const [replacement] = await db.transaction(async (tx) => {
      const [staled] = await tx.update(schema.dieMatchReviews).set({ status: "stale", updatedAt: staleAt })
        .where(and(eq(schema.dieMatchReviews.id, input.reviewId), eq(schema.dieMatchReviews.status, "pending")))
        .returning({ id: schema.dieMatchReviews.id });
      if (!staled) throw new Error("This DIE match review was resolved elsewhere");
      const [cancelled] = await tx.update(schema.feedbackPipelineRuns).set({
        status: "cancelled",
        currentStage: "human_review_checkpoint_stale",
        completedAt: staleAt,
        error: "The feedback changed after this review checkpoint was created.",
        updatedAt: staleAt,
      }).where(and(
        eq(schema.feedbackPipelineRuns.id, record.workflow.id),
        eq(schema.feedbackPipelineRuns.status, "needs_review"),
      )).returning({ id: schema.feedbackPipelineRuns.id });
      if (!cancelled) throw new Error("This feedback workflow is no longer waiting for review");
      await tx.update(schema.feedback).set({ analysisStatus: "pending", analysisError: null, updatedAt: staleAt })
        .where(and(eq(schema.feedback.id, record.feedback.id), eq(schema.feedback.organizationId, actor.organizationId)));
      return tx.insert(schema.feedbackPipelineRuns).values({
        organizationId: actor.organizationId,
        feedbackId: record.feedback.id,
        status: "pending",
        currentStage: "queued",
        context: { staleReviewId: record.review.id, previousWorkflowId: record.workflow.id, source_input_hash: currentSourceInputHash },
      }).returning({ id: schema.feedbackPipelineRuns.id });
    });
    try {
      await setSemanticIndexState({ organizationId: actor.organizationId, entityType: "feedback", entityId: record.feedback.id, status: "pending", attempted: false });
    } catch { /* Canonical feedback and replacement workflow remain saved. */ }
    return {
      reviewId: record.review.id,
      workflowId: replacement.id,
      previousWorkflowId: record.workflow.id,
      feedbackId: record.feedback.id,
      opportunityId: null,
      productContextItemId: null,
      resolution: null,
      status: "stale" as const,
    };
  }
  // A suggested related feedback item that has no Opportunity yet can still be confirmed as the same
  // problem: the PM's confirmation creates one Opportunity supported by both items.
  const suggestedFeedbackId = record.review.suggestedCandidateType === "feedback" && !record.review.suggestedOpportunityId
    ? record.review.suggestedCandidateId
    : null;
  if (input.resolution === "same_problem" && !record.review.suggestedOpportunityId && !record.review.suggestedContextItemId && !suggestedFeedbackId) {
    throw new Error("DIE did not suggest an existing Opportunity or product/work record for this review");
  }
  if (input.resolution === "attach_existing" && (!input.targetType || !input.targetId)) {
    throw new Error("Choose the Opportunity or product/work record to attach this feedback to");
  }
  const [alreadyLinked] = await db.select({ id: schema.opportunityFeedback.opportunityId, title: schema.opportunities.title })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.opportunities, eq(schema.opportunityFeedback.opportunityId, schema.opportunities.id))
    .where(and(eq(schema.opportunityFeedback.organizationId, actor.organizationId), eq(schema.opportunityFeedback.feedbackId, record.feedback.id)))
    .limit(1);
  if (alreadyLinked && input.resolution === "create_new_opportunity") {
    throw new Error(`This feedback is already evidence for “${alreadyLinked.title}”. Attach it there instead of creating a duplicate Opportunity.`);
  }
  const [suggestedFeedback] = input.resolution === "same_problem" && suggestedFeedbackId
    ? await db.select({
      id: schema.feedback.id, feedbackText: schema.feedback.feedbackText, company: schema.feedback.company, occurredAt: schema.feedback.occurredAt,
      problem: schema.feedbackAnalyses.underlyingProblem, outcome: schema.feedbackAnalyses.requestedOutcome,
      linkedOpportunityId: schema.opportunityFeedback.opportunityId,
    }).from(schema.feedback)
      .innerJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
      .leftJoin(schema.opportunityFeedback, and(eq(schema.opportunityFeedback.feedbackId, schema.feedback.id), eq(schema.opportunityFeedback.organizationId, actor.organizationId)))
      .where(and(eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt), eq(schema.feedback.id, suggestedFeedbackId)))
      .limit(1)
    : [];
  if (input.resolution === "same_problem" && suggestedFeedbackId && !suggestedFeedback) {
    throw new Error("The suggested related feedback is no longer available");
  }
  if (input.resolution === "different_problem" && !record.review.suggestedCandidateId) {
    throw new Error("DIE did not propose a match that can be rejected");
  }

  const [claimed] = await db.update(schema.dieMatchReviews).set({ status: "resolving", updatedAt: new Date() })
    .where(and(eq(schema.dieMatchReviews.id, input.reviewId), eq(schema.dieMatchReviews.status, "pending")))
    .returning({ id: schema.dieMatchReviews.id });
  if (!claimed) throw new Error("This DIE match review was resolved elsewhere");

  try {
    const groupWithSuggestedFeedback = input.resolution === "same_problem" && suggestedFeedback && !suggestedFeedback.linkedOpportunityId;
    const createsOpportunity = input.resolution === "create_new_opportunity" || Boolean(groupWithSuggestedFeedback);
    const synthesisKey = groupWithSuggestedFeedback ? "human_review.grouped_opportunity_synthesis" : "human_review.opportunity_synthesis";
    let synthesis = opportunitySynthesisSchema.safeParse(
      groupWithSuggestedFeedback
        ? workflowContext[synthesisKey]
        : workflowContext[synthesisKey] ?? workflowContext["opportunity.synthesis"],
    );
    let synthesisRunId: string | null = null;
    if (createsOpportunity && !synthesis.success) {
      const currentEvidence = {
        id: record.feedback.id,
        feedbackText: record.feedback.feedbackText,
        company: record.feedback.company,
        problem: record.analysis.underlyingProblem,
        outcome: record.analysis.requestedOutcome,
      };
      const execution = await executeDieTask({
          task: "opportunity.synthesis",
          structuredInput: {
            evidence: groupWithSuggestedFeedback && suggestedFeedback
              ? [{ id: suggestedFeedback.id, feedbackText: suggestedFeedback.feedbackText, company: suggestedFeedback.company, problem: suggestedFeedback.problem, outcome: suggestedFeedback.outcome }, currentEvidence]
              : [currentEvidence],
          },
          outputSchema: opportunitySynthesisSchema,
          context: {
            organizationId: actor.organizationId,
            entityType: "feedback",
            entityId: record.feedback.id,
            workflowId: record.workflow.id,
            stage: "human_review.opportunity_synthesis",
          },
          identityPolicy: { humanReviewResolution: groupWithSuggestedFeedback ? "same_problem_grouping" : "create_new_opportunity", reviewId: record.review.id },
        });
      synthesis = opportunitySynthesisSchema.safeParse(execution.output);
      synthesisRunId = execution.reusedFromRunId ?? execution.runId;
    }
    if (createsOpportunity && !synthesis.success) {
      throw new Error("DIE could not synthesize the new Opportunity from the stored feedback evidence");
    }

    const resolutionReason = input.rationale?.trim() || {
      same_problem: "The PM confirmed that the feedback describes the suggested Opportunity.",
      different_problem: "The PM confirmed that the proposed match describes a different problem.",
      create_new_opportunity: "The PM approved creating a separate Opportunity from this feedback.",
      attach_existing: "The PM attached this feedback to an existing record.",
      ignore: "The PM chose not to connect this feedback to an Opportunity.",
    }[input.resolution];
    const allRuns = await db.select({ id: schema.dieRuns.id }).from(schema.dieRuns)
      .where(eq(schema.dieRuns.workflowId, record.workflow.id)).orderBy(schema.dieRuns.createdAt);
    const dieRunIds = [...new Set([...record.review.dieRunIds, ...allRuns.map((run) => run.id), ...(synthesisRunId ? [synthesisRunId] : [])])];
    let opportunityId: string | null = null;
    let productContextItemId: string | null = null;
    let productContextType: string | null = null;

    await db.transaction(async (tx) => {
      if (input.resolution === "attach_existing" && input.targetType === "opportunity" && input.targetId) {
        const [opportunity] = await tx.select({ id: schema.opportunities.id }).from(schema.opportunities).where(and(
          eq(schema.opportunities.organizationId, actor.organizationId),
          eq(schema.opportunities.id, input.targetId),
        )).limit(1);
        if (!opportunity) throw new Error("The selected Opportunity is no longer available");
        opportunityId = opportunity.id;
      }
      if (input.resolution === "attach_existing" && input.targetType === "product_context" && input.targetId) {
        const [contextItem] = await tx.select().from(schema.productContextItems).where(and(
          eq(schema.productContextItems.organizationId, actor.organizationId),
          eq(schema.productContextItems.id, input.targetId),
        )).limit(1);
        if (!contextItem) throw new Error("The selected product/work record is no longer available");
        productContextItemId = contextItem.id;
        productContextType = contextItem.type;
      }
      if (input.resolution === "same_problem" && suggestedFeedback?.linkedOpportunityId) {
        opportunityId = suggestedFeedback.linkedOpportunityId;
      } else if (input.resolution === "same_problem") {
        if (record.review.suggestedOpportunityId) {
          const [opportunity] = await tx.select().from(schema.opportunities).where(and(
            eq(schema.opportunities.organizationId, actor.organizationId),
            eq(schema.opportunities.id, record.review.suggestedOpportunityId),
          )).limit(1);
          if (!opportunity) throw new Error("The suggested Opportunity is no longer available");
          opportunityId = opportunity.id;
        } else if (record.review.suggestedContextItemId) {
          const [contextItem] = await tx.select().from(schema.productContextItems).where(and(
            eq(schema.productContextItems.organizationId, actor.organizationId),
            eq(schema.productContextItems.id, record.review.suggestedContextItemId),
          )).limit(1);
          if (!contextItem) throw new Error("The suggested product/work record is no longer available");
          productContextItemId = contextItem.id;
          productContextType = contextItem.type;
        }
      }
      if (createsOpportunity && synthesis.success) {
        const occurredAt = [record.feedback.occurredAt, ...(groupWithSuggestedFeedback && suggestedFeedback ? [suggestedFeedback.occurredAt] : [])];
        const [created] = await tx.insert(schema.opportunities).values({
          organizationId: actor.organizationId,
          title: synthesis.data.title,
          problemStatement: synthesis.data.problemStatement,
          summary: synthesis.data.summary,
          status: "emerging",
          attentionLevel: "medium",
          inboxState: false,
          surfacedReason: null,
          firstSeenAt: new Date(Math.min(...occurredAt.map((date) => date.getTime()))),
          lastSeenAt: new Date(Math.max(...occurredAt.map((date) => date.getTime()))),
        }).returning({ id: schema.opportunities.id });
        opportunityId = created.id;
        if (groupWithSuggestedFeedback && suggestedFeedback) {
          await tx.insert(schema.opportunityFeedback).values({
            organizationId: actor.organizationId,
            opportunityId: created.id,
            feedbackId: suggestedFeedback.id,
            matchConfidence: record.review.matchConfidence,
            matchReason: resolutionReason,
          }).onConflictDoNothing();
        }
      }

      if (opportunityId) {
        await tx.insert(schema.opportunityFeedback).values({
          organizationId: actor.organizationId,
          opportunityId,
          feedbackId: record.feedback.id,
          matchConfidence: record.review.matchConfidence,
          matchReason: resolutionReason,
        }).onConflictDoNothing();
      }
      if (productContextItemId) {
        await tx.insert(schema.feedbackProductContext).values({
          organizationId: actor.organizationId,
          feedbackId: record.feedback.id,
          contextItemId: productContextItemId,
          matchConfidence: record.review.matchConfidence,
          matchReason: resolutionReason,
        }).onConflictDoNothing();
      }
      // "Keep separate" is a judgement the product has to remember, so it is recorded where retrieval and
      // the grouping job both already look. A deferral ("ignore") deliberately writes nothing here: the
      // feedback stays eligible for automatic grouping, which is what the PM was promised.
      if (input.resolution === "different_problem") {
        let rejectedOpportunityId = record.review.suggestedOpportunityId;
        if (!rejectedOpportunityId && record.review.suggestedCandidateType === "feedback" && record.review.suggestedCandidateId) {
          const [linked] = await tx.select({ opportunityId: schema.opportunityFeedback.opportunityId })
            .from(schema.opportunityFeedback)
            .where(and(
              eq(schema.opportunityFeedback.organizationId, actor.organizationId),
              eq(schema.opportunityFeedback.feedbackId, record.review.suggestedCandidateId),
            )).limit(1);
          rejectedOpportunityId = linked?.opportunityId ?? null;
        }
        if (rejectedOpportunityId) {
          await tx.insert(schema.groupingExclusions)
            .values({ organizationId: actor.organizationId, feedbackId: record.feedback.id, opportunityId: rejectedOpportunityId })
            .onConflictDoNothing();
        }
        if (record.review.suggestedContextItemId) {
          await tx.insert(schema.groupingExclusions)
            .values({ organizationId: actor.organizationId, feedbackId: record.feedback.id, contextItemId: record.review.suggestedContextItemId })
            .onConflictDoNothing();
        }
      }
      const humanReview = {
        reviewId: record.review.id,
        sourceInputHash: currentSourceInputHash,
        resolution: input.resolution,
        rationale: resolutionReason,
        resolvedByUserId: actor.userId,
        resolvedByName: actor.name,
        resolvedAt: new Date().toISOString(),
        opportunityId,
        productContextItemId,
      };
      await tx.update(schema.feedbackAnalyses).set({
        relationshipKind: opportunityId ? "opportunity" : productContextItemId ? (productContextType === "feature" ? "feature" : "work_item") : "none",
        relationshipTargetId: opportunityId ?? productContextItemId,
        relationshipConfidence: opportunityId || productContextItemId ? record.review.matchConfidence : 0,
        relationshipExplanation: resolutionReason,
        rawAnalysis: { ...record.analysis.rawAnalysis, humanReview },
        updatedAt: new Date(),
      }).where(and(
        eq(schema.feedbackAnalyses.feedbackId, record.feedback.id),
        eq(schema.feedbackAnalyses.organizationId, actor.organizationId),
      ));
      const [resolvedReview] = await tx.update(schema.dieMatchReviews).set({
        status: "resolved",
        resolution: input.resolution,
        rationale: input.rationale?.trim() || null,
        resolvedOpportunityId: opportunityId,
        resolvedContextItemId: productContextItemId,
        resolvedByUserId: actor.userId,
        resolvedByName: actor.name,
        resolvedAt: new Date(),
        dieRunIds,
        updatedAt: new Date(),
      }).where(and(eq(schema.dieMatchReviews.id, record.review.id), eq(schema.dieMatchReviews.status, "resolving")))
        .returning({ id: schema.dieMatchReviews.id });
      if (!resolvedReview) throw new Error("This DIE match review is no longer available to resolve");
      const nextContext = {
        ...workflowContext,
        ...(synthesis.success && createsOpportunity ? { [synthesisKey]: synthesis.data } : {}),
        human_review_resolution: humanReview,
        result: { feedbackId: record.feedback.id, opportunityId, productContextItemId, status: "completed" },
      };
      const [resumableWorkflow] = await tx.update(schema.feedbackPipelineRuns).set({
        status: "review_resolved",
        currentStage: "human_review_resolved",
        completedAt: null,
        context: nextContext,
        error: null,
        updatedAt: new Date(),
      }).where(and(
        eq(schema.feedbackPipelineRuns.id, record.workflow.id),
        eq(schema.feedbackPipelineRuns.organizationId, actor.organizationId),
        eq(schema.feedbackPipelineRuns.status, "needs_review"),
      )).returning({ id: schema.feedbackPipelineRuns.id });
      if (!resumableWorkflow) throw new Error("This feedback workflow is no longer waiting for review");
      await tx.update(schema.feedback).set({ analysisStatus: "processing", analysisError: null, updatedAt: new Date() })
        .where(and(eq(schema.feedback.id, record.feedback.id), and(eq(schema.feedback.organizationId, actor.organizationId), isNull(schema.feedback.deletedAt))));
    });

    return {
      reviewId: record.review.id,
      workflowId: record.workflow.id,
      feedbackId: record.feedback.id,
      opportunityId,
      productContextItemId,
      resolution: input.resolution,
      status: "resolved" as const,
    };
  } catch (error) {
    await db.update(schema.dieMatchReviews).set({ status: "pending", updatedAt: new Date() })
      .where(and(eq(schema.dieMatchReviews.id, input.reviewId), eq(schema.dieMatchReviews.status, "resolving")));
    throw error;
  }
}

function reconsiderationLabel(input: {
  type: "none" | "customer_count" | "enterprise_count" | "date" | "free_text";
  threshold: number | null;
  date: string | null;
  condition: string | null;
}) {
  if (input.type === "customer_count" && input.threshold) return `Reconsider after ${input.threshold} affected customer accounts.`;
  if (input.type === "enterprise_count" && input.threshold) return `Reconsider after ${input.threshold} explicitly identified enterprise customer accounts.`;
  if (input.type === "date" && input.date) return `Reconsider on ${input.date}.`;
  if (input.type === "free_text") return input.condition;
  return null;
}

export async function createDecision(input: {
  opportunityId: string;
  decision: "accepted" | "rejected" | "deferred";
  rationale: string;
  reconsideration: {
    type: "none" | "customer_count" | "enterprise_count" | "date" | "free_text";
    threshold: number | null;
    date: string | null;
    condition: string | null;
  };
}, actor: ProductActor) {
  if (["rejected", "deferred"].includes(input.decision) && !input.rationale.trim()) {
    throw new Error("A reason is required when declining or choosing Not now");
  }
  const db = getDatabase();
  const [opportunity] = await db
    .select()
    .from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, input.opportunityId)))
    .limit(1);
  if (!opportunity) throw new Error("Opportunity was not found");

  const evidence = await getOpportunityEvidence(actor.organizationId, input.opportunityId);
  const affectedAccounts = [...new Set(evidence.map((item) => item.company).filter(Boolean))];
  const evidenceSnapshot: EvidenceSnapshot = {
    feedbackCount: evidence.length,
    affectedAccounts,
    feedbackIds: evidence.map((item) => item.id),
    evidence: evidence.map((item) => ({
      feedbackId: item.id,
      customerName: item.customerName,
      company: item.company,
      text: item.feedbackText,
      occurredAt: item.occurredAt.toISOString(),
    })),
  };
  const reconsiderationCondition = reconsiderationLabel(input.reconsideration);
  const reconsiderationDate = input.reconsideration.type === "date" && input.reconsideration.date
    ? parseFeedbackDate(input.reconsideration.date)
    : null;

  const [created] = await db.transaction(async (tx) => {
    const decisionRows = await tx.insert(schema.productDecisions).values({
      organizationId: actor.organizationId,
      opportunityId: input.opportunityId,
      decision: input.decision,
      decisionMakerUserId: actor.userId,
      decisionMakerName: actor.name,
      rationale: input.rationale.trim() || "Committed based on the current customer evidence.",
      reconsiderationType: input.reconsideration.type,
      reconsiderationThreshold: input.reconsideration.threshold,
      reconsiderationDate,
      reconsiderationCondition,
      evidenceSnapshot,
    }).returning();
    await tx
      .update(schema.opportunities)
      .set({
        status: input.decision,
        inboxState: false,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, input.opportunityId)));
    return decisionRows;
  });
  return created;
}

const citationRules = "Cite supporting evidence inline using its citation key in square brackets, e.g. [E1] for customer feedback, [W1] for linked work, [D1] for prior decisions. Every requirement, goal, problem statement, success measure, and user story must cite at least one key. Do not cite in Context, Non-goals, Risks, Assumptions or Open Questions. Never invent keys. Anything not supported by a citation belongs under Open Questions. Never draw charts, graphs or diagrams with characters such as █ or inside code blocks: when numbers are worth comparing, use a short Markdown table.";

const customerFacingRules = "This document is read by customers. Do not cite evidence keys or add a sources list. Never mention any customer other than the one addressed, and never mention revenue, ARR, impact scores, priorities or internal notes. Never draw charts or use code blocks.";

// Numbered citations let every claim in a generated artifact be traced to a real customer or record.
async function artifactEvidence(organizationId: string, opportunityId: string) {
  const db = getDatabase();
  const evidence = await getOpportunityEvidence(organizationId, opportunityId);
  const citations: Record<string, ArtifactCitation> = {};
  const evidenceInput = evidence.map((item, index) => {
    const key = `E${index + 1}`;
    citations[key] = {
      kind: "feedback", id: item.id, label: `${item.customerName}, ${item.company}`,
      detail: [item.segment, item.arr ? formatArr(item.arr, item.currency) + " ARR" : null, item.occurredAt.toISOString().slice(0, 10)].filter(Boolean).join(" · "),
      quote: item.feedbackText, customerName: item.customerName, company: item.company, arr: item.arr, occurredAt: item.occurredAt.toISOString(),
    };
    return {
      citation: key, customerName: item.customerName, company: item.company, segment: item.segment, arr: item.arr, plan: item.plan,
      source: item.source, occurredAt: item.occurredAt.toISOString(), feedback: item.feedbackText,
      underlyingProblem: item.underlyingProblem, requestedOutcome: item.requestedOutcome, severity: item.severity, urgency: item.urgency,
    };
  });
  const workRows = await db.selectDistinct({ item: schema.productContextItems }).from(schema.productContextItems)
    .where(and(eq(schema.productContextItems.organizationId, organizationId), sql`(
      ${schema.productContextItems.id} IN (SELECT context_item_id FROM opportunity_product_context WHERE opportunity_id = ${opportunityId})
      OR ${schema.productContextItems.id} IN (SELECT fpc.context_item_id FROM feedback_product_context fpc JOIN opportunity_feedback ofb ON ofb.feedback_id = fpc.feedback_id WHERE ofb.opportunity_id = ${opportunityId})
    )`));
  const linkedWork = workRows.map(({ item }, index) => {
    const key = `W${index + 1}`;
    const identifier = typeof item.metadata.identifier === "string" ? item.metadata.identifier : null;
    const planning = planningFromMetadata(item.metadata);
    const planningSummary = planning ? describePlanning(planning).summary : null;
    citations[key] = { kind: "work", id: item.id, label: identifier ? `${identifier} ${item.title}` : item.title, detail: [item.type.replaceAll("_", " "), item.status, planningSummary].filter(Boolean).join(" · "), url: item.url };
    return { citation: key, title: item.title, type: item.type, status: item.status, identifier, description: item.description, planning: planningSummary, estimate: planning?.estimate ?? null };
  });
  const decisionRows = await db.select({ decision: schema.productDecisions, title: schema.opportunities.title }).from(schema.productDecisions)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.productDecisions.opportunityId))
    .where(and(eq(schema.productDecisions.organizationId, organizationId), sql`(
      ${schema.productDecisions.opportunityId} = ${opportunityId}
      OR ${schema.productDecisions.opportunityId} IN (SELECT id FROM opportunities WHERE merged_into_opportunity_id = ${opportunityId})
    )`))
    .orderBy(desc(schema.productDecisions.createdAt)).limit(5);
  const priorDecisions = decisionRows.map(({ decision, title }, index) => {
    const key = `D${index + 1}`;
    citations[key] = { kind: "decision", id: decision.id, label: `${decision.decision} — ${title}`, detail: `${decision.decisionMakerName} · ${decision.createdAt.toISOString().slice(0, 10)}`, quote: decision.rationale };
    return { citation: key, decision: decision.decision, rationale: decision.rationale, decidedAt: decision.createdAt.toISOString(), reconsiderationCondition: decision.reconsiderationCondition };
  });
  return { citations, evidence: evidenceInput, linkedWork, priorDecisions };
}

function artifactTask(type: ArtifactType) {
  const tasks = {
    "Opportunity Brief": "artifact.opportunity_brief",
    PRD: "artifact.prd",
    "User Stories": "artifact.user_stories",
    "Acceptance Criteria": "artifact.acceptance_criteria",
    "Bug Report": "artifact.bug_report",
    "Business Case": "artifact.business_case",
    "Customer Update": "artifact.customer_update",
    "Support Article": "artifact.support_article",
    "Release Notes": "artifact.release_notes",
    "Sales Talk Track": "artifact.sales_talk_track",
  } as const;
  return tasks[type];
}

export async function createArtifact(input: { opportunityId: string; artifactType: ArtifactType }, actor: ProductActor) {
  const db = getDatabase();
  const [opportunity] = await db
    .select()
    .from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, input.opportunityId)))
    .limit(1);
  if (!opportunity) throw new Error("Opportunity was not found");
  if (opportunity.status === "merged") throw new Error("This problem was combined into another one. Draft the document there.");
  if (opportunity.status !== "accepted" && !noCommitDocuments.includes(input.artifactType)) throw new Error("Only committed problems can generate documents");
  const customerFacing = customerFacingDocuments.includes(input.artifactType);

  const { citations, evidence, linkedWork, priorDecisions } = await artifactEvidence(actor.organizationId, opportunity.id);
  const execution = await runArtifactGeneration(
    artifactTask(input.artifactType),
    {
      opportunity: {
        id: opportunity.id,
        title: opportunity.title,
        problemStatement: opportunity.problemStatement,
        summary: opportunity.summary,
        status: opportunity.status,
        impactScore: opportunity.impactScore,
        affectedAccounts: opportunity.accountCount,
        totalArr: opportunity.totalArr,
      },
      evidence,
      linkedWork,
      priorDecisions,
      citationRules: customerFacing ? customerFacingRules : citationRules,
      audience: documentTeam[input.artifactType],
      outputFormat: "Markdown document (not JSON)",
    },
    { organizationId: actor.organizationId, entityType: "opportunity", entityId: opportunity.id },
  );
  const generationRunId = execution.reusedFromRunId ?? execution.runId;

  const title = `${opportunity.title} — ${input.artifactType}`;
  return db.transaction(async (tx) => {
    const [artifact] = await tx.insert(schema.artifacts).values({
      organizationId: actor.organizationId,
      opportunityId: opportunity.id,
      title,
      type: input.artifactType,
      createdByUserId: actor.userId,
      generationRunId,
    }).onConflictDoNothing({ target: schema.artifacts.generationRunId }).returning();
    if (!artifact) {
      const [existing] = await tx.select().from(schema.artifacts).where(and(
        eq(schema.artifacts.organizationId, actor.organizationId),
        eq(schema.artifacts.generationRunId, generationRunId),
      )).limit(1);
      if (!existing) throw new Error("The generated artifact could not be loaded");
      return { ...existing, reused: true };
    }
    await tx.insert(schema.artifactVersions).values({
      organizationId: actor.organizationId,
      artifactId: artifact.id,
      version: 1,
      // Customer-facing documents carry no citations, so they are neither checked for them nor linked to sources.
      content: customerFacing ? artifactContentToMarkdown(execution.output, title) : annotateUncitedClaims(artifactContentToMarkdown(execution.output, title)),
      createdByUserId: actor.userId,
      createdByName: "Happy Morse",
      generationType: "ai_generated",
      generationRunId,
      citations: customerFacing ? {} : citations,
    });
    return { ...artifact, reused: false };
  });
}

async function getArtifact(organizationId: string, artifactId: string) {
  const db = getDatabase();
  const [artifact] = await db
    .select()
    .from(schema.artifacts)
    .where(and(eq(schema.artifacts.organizationId, organizationId), eq(schema.artifacts.id, artifactId)))
    .limit(1);
  if (!artifact) throw new Error("Artifact was not found");
  return artifact;
}

async function addArtifactVersion(input: {
  artifactId: string;
  content: string;
  instruction?: string;
  generationType: string;
  generationRunId?: string;
  citations?: Record<string, ArtifactCitation>;
}, actor: ProductActor) {
  const db = getDatabase();
  const artifact = await getArtifact(actor.organizationId, input.artifactId);
  // Changing an approved document is allowed: the new version goes back to draft and needs approving again.
  return db.transaction(async (tx) => {
    // Lock the artifact so concurrent edits get sequential version numbers.
    const [locked] = await tx.select({ currentVersion: schema.artifacts.currentVersion, status: schema.artifacts.status }).from(schema.artifacts)
      .where(and(eq(schema.artifacts.organizationId, actor.organizationId), eq(schema.artifacts.id, artifact.id))).for("update").limit(1);
    if (!locked) throw new Error("Artifact was not found");
    const nextVersion = locked.currentVersion + 1;
    const values = {
      organizationId: actor.organizationId,
      artifactId: artifact.id,
      version: nextVersion,
      content: input.content,
      revisionInstruction: input.instruction,
      createdByUserId: actor.userId,
      createdByName: actor.name,
      generationType: input.generationType,
      generationRunId: input.generationRunId,
      citations: input.citations ?? {},
    };
    const [created] = input.generationRunId
      ? await tx.insert(schema.artifactVersions).values(values)
        .onConflictDoNothing({ target: schema.artifactVersions.generationRunId }).returning({ id: schema.artifactVersions.id })
      : await tx.insert(schema.artifactVersions).values(values).returning({ id: schema.artifactVersions.id });
    if (!created) return { version: locked.currentVersion, created: false };
    await tx
      .update(schema.artifacts)
      .set({ currentVersion: nextVersion, updatedAt: new Date(), ...(locked.status === "approved" ? { status: "draft", approvedByUserId: null, approvedAt: null } : {}) })
      .where(and(eq(schema.artifacts.organizationId, actor.organizationId), eq(schema.artifacts.id, artifact.id)));
    return { version: nextVersion, created: true };
  });
}

export async function saveArtifactRevision(input: { artifactId: string; content: string }, actor: ProductActor) {
  const db = getDatabase();
  const artifact = await getArtifact(actor.organizationId, input.artifactId);
  const [current] = await db.select({ citations: schema.artifactVersions.citations }).from(schema.artifactVersions)
    .where(and(eq(schema.artifactVersions.artifactId, artifact.id), eq(schema.artifactVersions.version, artifact.currentVersion))).limit(1);
  // Manual edits keep the evidence citations of the version they were edited from.
  return addArtifactVersion({ ...input, generationType: "manual_edit", citations: current?.citations ?? {} }, actor);
}

export async function reviseArtifact(input: { artifactId: string; instruction: string }, actor: ProductActor) {
  const db = getDatabase();
  const artifact = await getArtifact(actor.organizationId, input.artifactId);
  const [current] = await db
    .select()
    .from(schema.artifactVersions)
    .where(and(
      eq(schema.artifactVersions.organizationId, actor.organizationId),
      eq(schema.artifactVersions.artifactId, artifact.id),
      eq(schema.artifactVersions.version, artifact.currentVersion),
    ))
    .limit(1);
  if (!current) throw new Error("Artifact content was not found");
  if (revisionAction(input.instruction)) throw new Error("That asks to send or download the document, not to change it, so no new version was saved.");

  const execution = await runArtifactGeneration(
    "artifact.revision",
    {
      revisionRequest: input.instruction,
      currentArtifact: current.content,
      availableCitations: Object.entries(current.citations).map(([key, citation]) => ({ citation: key, ...citation })),
      citationRules,
      outputFormat: "Markdown document (not JSON)",
    },
    { organizationId: actor.organizationId, entityType: "artifact", entityId: artifact.id },
  );
  const revised = artifactContentToMarkdown(execution.output, artifact.title);
  const problem = revisionProblem(current.content, revised);
  if (problem) throw new Error(problem);
  // A reused revision (same instruction on identical content) must still produce a new version, so the
  // generation run is only linked when this request actually executed it.
  return addArtifactVersion({
    artifactId: artifact.id,
    content: annotateUncitedClaims(revised),
    instruction: input.instruction,
    generationType: "ai_revision",
    generationRunId: execution.reused ? undefined : execution.runId,
    citations: current.citations,
  }, actor);
}

/** Makes an earlier version the newest one again, as a new version, so nothing is lost. */
export async function restoreArtifactVersion(input: { artifactId: string; version: number }, actor: ProductActor) {
  const artifact = await getArtifact(actor.organizationId, input.artifactId);
  if (input.version === artifact.currentVersion) throw new Error("That is already the current version.");
  const [earlier] = await getDatabase().select().from(schema.artifactVersions).where(and(
    eq(schema.artifactVersions.organizationId, actor.organizationId),
    eq(schema.artifactVersions.artifactId, artifact.id),
    eq(schema.artifactVersions.version, input.version),
  )).limit(1);
  if (!earlier) throw new Error("That version no longer exists.");
  return addArtifactVersion({
    artifactId: artifact.id,
    content: earlier.content,
    instruction: `Restored version ${input.version}`,
    generationType: "restore",
    citations: earlier.citations,
  }, actor);
}

export async function approveArtifact(artifactId: string, actor: ProductActor) {
  const db = getDatabase();
  await getArtifact(actor.organizationId, artifactId);
  await db
    .update(schema.artifacts)
    .set({ status: "approved", approvedByUserId: actor.userId, approvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(schema.artifacts.organizationId, actor.organizationId), eq(schema.artifacts.id, artifactId)));
}

// Scheduled sweep for conditions that become true with time alone. Evidence-based conditions are
// evaluated when new evidence is attached (refreshOpportunity), never on workspace reads.
export async function evaluateDueReconsiderations(now = new Date()) {
  const due = await getDatabase().selectDistinct({
    organizationId: schema.productDecisions.organizationId,
    opportunityId: schema.productDecisions.opportunityId,
  }).from(schema.productDecisions).where(and(
    eq(schema.productDecisions.reconsiderationType, "date"),
    eq(schema.productDecisions.needsReview, false),
    inArray(schema.productDecisions.decision, ["rejected", "deferred"]),
    sql`${schema.productDecisions.reconsiderationDate} <= ${now}`,
  ));
  for (const row of due) await evaluateReconsideration(row.organizationId, row.opportunityId);
  return { evaluated: due.length };
}

// Recommendations are generated only when the PM asks for one.
export async function recommendOpportunityAction(opportunityId: string, actor: ProductActor) {
  const db = getDatabase();
  const [opportunity] = await db.select().from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, actor.organizationId), eq(schema.opportunities.id, opportunityId))).limit(1);
  if (!opportunity) throw new Error("Opportunity was not found");
  const evidence = await getOpportunityEvidence(actor.organizationId, opportunity.id);
  if (evidence.length === 0) throw new Error("This Opportunity has no customer evidence to base a recommendation on");
  const decisions = await db.select({
    decision: schema.productDecisions.decision,
    rationale: schema.productDecisions.rationale,
    reconsiderationCondition: schema.productDecisions.reconsiderationCondition,
    createdAt: schema.productDecisions.createdAt,
  }).from(schema.productDecisions).where(and(
    eq(schema.productDecisions.organizationId, actor.organizationId),
    eq(schema.productDecisions.opportunityId, opportunity.id),
  )).orderBy(desc(schema.productDecisions.createdAt)).limit(5);
  const relatedWorkRows = await db.selectDistinct({
    title: schema.productContextItems.title,
    type: schema.productContextItems.type,
    status: schema.productContextItems.status,
    metadata: schema.productContextItems.metadata,
  }).from(schema.opportunityFeedback)
    .innerJoin(schema.feedbackProductContext, and(
      eq(schema.feedbackProductContext.feedbackId, schema.opportunityFeedback.feedbackId),
      eq(schema.feedbackProductContext.organizationId, actor.organizationId),
    ))
    .innerJoin(schema.productContextItems, eq(schema.feedbackProductContext.contextItemId, schema.productContextItems.id))
    .where(and(eq(schema.opportunityFeedback.organizationId, actor.organizationId), eq(schema.opportunityFeedback.opportunityId, opportunity.id)));
  const relatedWork = relatedWorkRows.map(({ metadata, ...item }) => {
    const planning = planningFromMetadata(metadata);
    return { ...item, planning: planning ? describePlanning(planning).summary : null, estimate: planning?.estimate ?? null };
  });
  const factors = opportunity.impactFactors;
  const execution = await executeDieTask({
    task: "opportunity.recommendation",
    structuredInput: {
      opportunity: { title: opportunity.title, problemStatement: opportunity.problemStatement, summary: opportunity.summary, status: opportunity.status },
      // The same ranking inputs the PM sees, so the recommendation cannot contradict the ranking silently.
      impact: {
        score: opportunity.impactScore, trend: opportunity.trend, affectedCompanies: opportunity.accountCount, totalArr: opportunity.totalArr,
        segments: factors.segments ?? {}, explanation: factors.explanation ?? [],
      },
      evidence: evidence.map((item) => ({
        company: item.company, arr: item.arr, currency: item.currency, segment: item.segment, plan: item.plan, customerValue: item.customerValue, feedback: item.feedbackText,
        problem: item.underlyingProblem, severity: item.severity, urgency: item.urgency, occurredAt: item.occurredAt.toISOString(),
      })),
      priorDecisions: decisions.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
      relatedWork,
    },
    outputSchema: recommendationSchema,
    context: { organizationId: actor.organizationId, entityType: "opportunity", entityId: opportunity.id, stage: "opportunity.recommendation" },
  });
  return { opportunityId: opportunity.id, ...execution.output, reused: execution.reused };
}

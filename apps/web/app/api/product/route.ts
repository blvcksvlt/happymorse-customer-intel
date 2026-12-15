import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { clerkClient } from "@clerk/nextjs/server";
import { pushLinearEvidenceSummary } from "@happymorse/integrations";
import { getOrganizationContext } from "@happymorse/authentication/server";
import { consumeRateLimit } from "@happymorse/database/security";
import { withTenantDatabase } from "@happymorse/database";
import {
  approveArtifact,
  createConversationFeedback,
  dismissAttentionSignal,
  dismissDecisionCard,
  restoreDecisionCard,
  failedAnalysisFeedbackIds,
  prepareProcessingRetries,
  processingRetryCandidates,
  mergeOpportunities,
  moveFeedback,
  splitOpportunity,
  deleteFeedback,
  deleteFeedbackBulk,
  restoreFeedbackBulk,
  createArtifact,
  createDecision,
  failFeedbackPipeline,
  failFeedbackSemanticDispatch,
  getWorkspaceSnapshot,
  importFeedback,
  importProductContext,
  ingestFeedback,
  ingestProductContext,
  failProductContextItem,
  reanalyzeFeedback,
  recommendOpportunityAction,
  prepareFeedbackSemanticRetry,
  resolveMatchReview,
  retryMatchReview,
  retryProductContextItem,
  reviseArtifact,
  saveArtifactRevision,
  setSemanticIndexState,
  stopFeedbackProcessing,
  workflowActionSchema,
} from "@happymorse/product-intelligence";
import { NextResponse } from "next/server";
import { ChallengeRequiredError, assertChallengeAcknowledged, linkChallengeToDecision } from "@happymorse/challenge";
import { enqueueFeedbackIntelligence, enqueueFeedbackReviewContinuation, enqueueFeedbackSemanticIndex, enqueueProductContext, enqueueSourceDocument, enqueueWorkspaceClustering } from "@happymorse/workflows";

export const maxDuration = 300;

function failure(error: unknown) {
  if (error instanceof ChallengeRequiredError) return NextResponse.json({ error: error.message, code: "challenge_required" }, { status: 409 });
  return apiFailure(error, "Something went wrong. Try again.");
}

// On unless CHALLENGE_REQUIRED=false, so the human checkpoint can't be skipped by accident.
function challengeRequired() {
  return process.env.CHALLENGE_REQUIRED?.trim().toLowerCase() !== "false";
}

async function actor() {
  const context = await getOrganizationContext();
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(context.userId);
  return {
    organizationId: context.organizationId,
    userId: context.userId,
    name: user.fullName || user.primaryEmailAddress?.emailAddress || "Product manager",
    role: context.organizationRole,
  };
}

const adminActions = new Set([
  "delete-feedback", "delete-feedback-bulk", "restore-feedback-bulk", "stop-feedback-processing",
  "resolve-match-review", "resolve-match-reviews", "move-feedback", "split-opportunity", "merge-opportunities",
  "dismiss-attention-signal", "dismiss-decision-card", "restore-decision-card", "retry-failed-processing",
  "run-clustering", "push-linear-evidence", "decide", "generate-artifact", "save-artifact", "revise-artifact",
  "approve-artifact",
]);

async function dispatchFeedback<T extends { workflowId: string; feedbackId: string; status: string; shouldEnqueue?: boolean }>(result: T, organizationId: string) {
  if (result.shouldEnqueue === false) {
    return { ...result, outcome: "SUCCESS" as const, canonicalSaved: true, unchanged: true };
  }
  try {
    await enqueueFeedbackIntelligence({ workflowId: result.workflowId, feedbackId: result.feedbackId, organizationId });
    return { ...result, outcome: "SUCCESS" as const, canonicalSaved: true, semanticStatus: "pending" as const };
  } catch {
    const localMessage = process.env.INNGEST_DEV === "1"
      ? "The local intelligence worker is unavailable. Restart Happy Morse with bun run dev, then retry analysis."
      : "The intelligence workflow could not be queued. Check the Inngest configuration and retry analysis.";
    try { await failFeedbackPipeline(result.workflowId, new Error(localMessage)); } catch { /* Canonical feedback remains saved. */ }
    try { await failFeedbackSemanticDispatch(result.feedbackId, organizationId); } catch { /* Canonical feedback remains saved. */ }
    return { ...result, status: "failed" as const, outcome: "SUCCESS_WITH_WARNINGS" as const, canonicalSaved: true, semanticStatus: "failed" as const, error: localMessage };
  }
}

async function dispatchReviewContinuation<T extends { reviewId: string; workflowId: string; feedbackId: string }>(result: T, organizationId: string) {
  try {
    await enqueueFeedbackReviewContinuation({ reviewId: result.reviewId, workflowId: result.workflowId, feedbackId: result.feedbackId, organizationId });
    return { ...result, outcome: "SUCCESS" as const, canonicalSaved: true };
  } catch {
    const error = "The PM decision is saved, but its continuation could not be queued. Use Retry analysis on this feedback to resume it.";
    // Mark the workflow (not semantic indexing) as failed so the feedback shows a retry action.
    try { await failFeedbackPipeline(result.workflowId, new Error(error)); } catch { /* Canonical review remains saved. */ }
    return { ...result, status: "failed" as const, outcome: "SUCCESS_WITH_WARNINGS" as const, canonicalSaved: true, error };
  }
}

async function dispatchProductContext<T extends { itemId: string | null; areaId?: string | null; status: string; shouldIndex?: boolean }>(result: T, organizationId: string) {
  const entityId = result.itemId ?? result.areaId;
  if (!entityId) return result;
  if (result.shouldIndex === false) {
    const semanticStatus = result.status === "failed" ? "failed" as const
      : ["pending", "processing"].includes(result.status) ? "pending" as const : "indexed" as const;
    return { ...result, outcome: "SUCCESS" as const, canonicalSaved: true, semanticStatus, unchanged: true };
  }
  try {
    await enqueueProductContext({ itemId: result.itemId ?? undefined, areaId: result.itemId ? undefined : result.areaId ?? undefined, organizationId });
    return { ...result, outcome: "SUCCESS" as const, canonicalSaved: true, semanticStatus: "pending" as const };
  } catch {
    const safe = new Error("Canonical data is saved, but semantic indexing could not be queued. Retry indexing.");
    try {
      if (result.itemId) await failProductContextItem(result.itemId, organizationId, safe, "dispatch");
      else await setSemanticIndexState({ organizationId, entityType: "product_area", entityId, status: "failed", error: safe.message });
    } catch { /* Canonical Product Context remains saved. */ }
    return { ...result, outcome: "SUCCESS_WITH_WARNINGS" as const, canonicalSaved: true, semanticStatus: "failed" as const, error: safe.message };
  }
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => NextResponse.json(await getWorkspaceSnapshot(context.organizationId)));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const currentActor = await actor();
    const action = workflowActionSchema.parse(await request.json());
    if (adminActions.has(action.action) && currentActor.role !== "org:admin") {
      return NextResponse.json({ error: "Only a workspace admin can perform this action." }, { status: 403 });
    }
    return withTenantDatabase(currentActor.organizationId, async () => {
    const requestRate = await consumeRateLimit({
      scope: "product-mutation-minute",
      identifier: `${currentActor.organizationId}:${currentActor.userId}`,
      limit: 60,
      windowMs: 60_000,
    });
    const actionCost = action.action === "import-feedback" || action.action === "import-product-context" ? action.inputs.length
      : action.action === "delete-feedback-bulk" || action.action === "restore-feedback-bulk" || action.action === "stop-feedback-processing" ? action.feedbackIds.length
        : action.action === "resolve-match-reviews" ? action.reviewIds.length
          : action.action === "run-clustering" || action.action === "retry-failed-processing" ? 10 : 1;
    const dailyRate = await consumeRateLimit({
      scope: "product-work-daily",
      identifier: currentActor.organizationId,
      limit: 2_000,
      windowMs: 24 * 60 * 60_000,
      cost: actionCost,
    });
    if (!requestRate.allowed || !dailyRate.allowed) {
      return NextResponse.json({ error: "This workspace has reached its processing limit. Try again after the limit resets." }, {
        status: 429,
        headers: { "Retry-After": String(Math.max(requestRate.retryAfterSeconds, dailyRate.retryAfterSeconds)) },
      });
    }

    switch (action.action) {
      case "delete-feedback":
        return NextResponse.json(await deleteFeedback(action.feedbackId, currentActor));
      case "delete-feedback-bulk":
        return NextResponse.json(await deleteFeedbackBulk(action.feedbackIds, currentActor));
      case "restore-feedback-bulk":
        return NextResponse.json(await restoreFeedbackBulk(action.feedbackIds, currentActor));
      case "stop-feedback-processing":
        return NextResponse.json(await stopFeedbackProcessing(action.feedbackIds, currentActor));
      case "add-feedback":
        {
          const result = await ingestFeedback(action.input, currentActor);
          return NextResponse.json(await dispatchFeedback(result, currentActor.organizationId), { status: 202 });
        }
      case "reanalyze-feedback":
        {
          const result = await reanalyzeFeedback(action.feedbackId, currentActor);
          if (result.mode === "continuation") {
            return NextResponse.json(await dispatchReviewContinuation(result, currentActor.organizationId), { status: 202 });
          }
          return NextResponse.json(await dispatchFeedback(result, currentActor.organizationId), { status: 202 });
        }
      case "retry-feedback-index":
        {
          const result = await prepareFeedbackSemanticRetry(action.feedbackId, currentActor);
          try {
            await enqueueFeedbackSemanticIndex({ feedbackId: result.feedbackId, organizationId: currentActor.organizationId });
            return NextResponse.json({ ...result, outcome: "SUCCESS" as const, canonicalSaved: true }, { status: 202 });
          } catch {
            const error = "Canonical feedback is saved, but semantic indexing could not be queued. Retry indexing.";
            try { await failFeedbackSemanticDispatch(result.feedbackId, currentActor.organizationId); } catch { /* Canonical feedback remains saved. */ }
            return NextResponse.json({ ...result, status: "failed", outcome: "SUCCESS_WITH_WARNINGS" as const, canonicalSaved: true, error }, { status: 202 });
          }
        }
      case "resolve-match-review":
        {
          const result = await resolveMatchReview(action, currentActor);
          if (result.status === "stale") {
            return NextResponse.json(await dispatchFeedback({ ...result, status: "pending" as const }, currentActor.organizationId), { status: 202 });
          }
          return NextResponse.json(await dispatchReviewContinuation(result, currentActor.organizationId), { status: 202 });
        }
      case "retry-match-review":
        {
          const result = await retryMatchReview(action.reviewId, currentActor);
          return NextResponse.json(await dispatchFeedback(result, currentActor.organizationId), { status: 202 });
        }
      case "resolve-match-reviews":
        {
          // Grouped review: one PM decision applied to every selected item.
          const results = [];
          for (const reviewId of action.reviewIds) {
            try {
              const result = await resolveMatchReview({ reviewId, resolution: action.resolution, rationale: "" }, currentActor);
              results.push(result.status === "stale"
                ? await dispatchFeedback({ ...result, status: "pending" as const }, currentActor.organizationId)
                : await dispatchReviewContinuation(result, currentActor.organizationId));
            } catch (error) {
              console.error("Grouped match review failed:", error);
              results.push({ reviewId, outcome: "FAILED" as const, error: "Could not resolve this item" });
            }
          }
          return NextResponse.json({ results }, { status: 202 });
        }
      case "move-feedback":
        return NextResponse.json(await moveFeedback(action, currentActor));
      case "split-opportunity":
        return NextResponse.json(await splitOpportunity(action, currentActor));
      case "merge-opportunities":
        return NextResponse.json(await mergeOpportunities(action, currentActor));
      case "dismiss-attention-signal":
        return NextResponse.json(await dismissAttentionSignal(action.feedbackId, currentActor));
      case "dismiss-decision-card":
        return NextResponse.json(await dismissDecisionCard(action, currentActor));
      case "restore-decision-card":
        return NextResponse.json(await restoreDecisionCard(action, currentActor));
      case "retry-failed-processing":
        {
          // One button for everything that could not finish; each record resumes from where it stopped.
          const prepared = await prepareProcessingRetries(await processingRetryCandidates({ organizationId: currentActor.organizationId, respectBackoff: false, limit: 500 }));
          await Promise.all([
            ...prepared.feedback.map((item) => enqueueFeedbackSemanticIndex({ feedbackId: item.feedbackId, organizationId: item.organizationId })),
            ...(prepared.context.length ? [enqueueProductContext(prepared.context.map((item) => ({ itemId: item.itemId, organizationId: item.organizationId })))] : []),
          ]);
          let analyses = 0;
          for (const feedbackId of await failedAnalysisFeedbackIds(currentActor.organizationId)) {
            try {
              const result = await reanalyzeFeedback(feedbackId, currentActor);
              if (result.mode === "continuation") await dispatchReviewContinuation(result, currentActor.organizationId);
              else await dispatchFeedback(result, currentActor.organizationId);
              analyses += 1;
            } catch { /* Left for the next retry. */ }
          }
          return NextResponse.json({ retried: prepared.feedback.length + prepared.context.length + analyses }, { status: 202 });
        }
      case "run-clustering":
        await enqueueWorkspaceClustering(currentActor.organizationId);
        return NextResponse.json({ queued: true }, { status: 202 });
      case "push-linear-evidence":
        return NextResponse.json(await pushLinearEvidenceSummary({
          organizationId: currentActor.organizationId, userId: currentActor.userId, contextItemId: action.contextItemId, approvalConfirmed: action.approvalConfirmed,
        }));
      case "add-conversation":
        {
          const stored = await createConversationFeedback(action.input, currentActor);
          if (stored.changed) await enqueueSourceDocument({ documentId: stored.documentId, organizationId: currentActor.organizationId });
          return NextResponse.json({ ...stored, outcome: "SUCCESS" as const }, { status: 202 });
        }
      case "recommend-opportunity":
        return NextResponse.json(await recommendOpportunityAction(action.opportunityId, currentActor));
      case "import-feedback":
        {
          const results = await importFeedback(action.inputs, currentActor);
          const dispatched = await Promise.all(results.map((result) => result.rejected
            ? { ...result, outcome: "FAILED" as const, canonicalSaved: false }
            : dispatchFeedback(result, currentActor.organizationId)));
          const outcome = dispatched.every((result) => result.outcome === "FAILED") ? "FAILED"
            : dispatched.some((result) => result.outcome !== "SUCCESS") ? "SUCCESS_WITH_WARNINGS" : "SUCCESS";
          return NextResponse.json({ outcome, results: dispatched }, { status: outcome === "FAILED" ? 400 : 202 });
        }
      case "add-product-context":
        {
          const result = await ingestProductContext(action.input, currentActor);
          return NextResponse.json(await dispatchProductContext(result, currentActor.organizationId), { status: 202 });
        }
      case "retry-product-context":
        {
          const result = await retryProductContextItem(action.itemId, currentActor);
          return NextResponse.json(await dispatchProductContext(result, currentActor.organizationId), { status: 202 });
        }
      case "import-product-context":
        {
          const results = await importProductContext(action.inputs, currentActor);
          const dispatched = await Promise.all(results.map((result) => dispatchProductContext(result, currentActor.organizationId)));
          const canonicalFailures = dispatched.filter((result) => !result.itemId && result.status === "failed").length;
          const semanticWarnings = dispatched.some((result) => "outcome" in result && result.outcome === "SUCCESS_WITH_WARNINGS");
          const outcome = canonicalFailures === dispatched.length ? "FAILED" : canonicalFailures > 0 || semanticWarnings ? "SUCCESS_WITH_WARNINGS" : "SUCCESS";
          return NextResponse.json({ outcome, results: dispatched }, { status: outcome === "FAILED" ? 400 : 202 });
        }
      case "decide":
        {
          // Challenge before you decide: Commit is refused until the PM has acknowledged the
          // challenge for this problem's current evidence.
          const challenge = action.decision === "accepted" && challengeRequired()
            ? await assertChallengeAcknowledged(action.opportunityId, action.challengeId, currentActor)
            : null;
          const decision = await createDecision(action, currentActor);
          if (challenge) await linkChallengeToDecision(challenge.id, decision!.id, currentActor);
          return NextResponse.json(decision);
        }
      case "generate-artifact":
        return NextResponse.json(await createArtifact(action, currentActor));
      case "save-artifact":
        await saveArtifactRevision(action, currentActor);
        return NextResponse.json({ ok: true });
      case "revise-artifact":
        await reviseArtifact(action, currentActor);
        return NextResponse.json({ ok: true });
      case "approve-artifact":
        await approveArtifact(action.artifactId, currentActor);
        return NextResponse.json({ ok: true });
    }
    });
  } catch (error) {
    return failure(error);
  }
}

import {
  analyzeFeedback,
  commitFeedbackIntelligence,
  createMatchReviewCheckpoint,
  createFeedbackEmbedding,
  evaluateDueReconsiderations,
  evaluatePipelinePolicies,
  failFeedbackPipeline,
  finishFeedbackPipeline,
  isFeedbackPipelineCancelledError,
  matchFeedback,
  prepareFeedbackReviewContinuation,
  projectFeedbackGraph,
  processFeedbackSemanticIndex,
  refreshFeedbackOpportunity,
  retrieveFeedbackContext,
  startFeedbackPipeline,
  synthesizeOpportunity,
  verifyFeedbackMatch,
} from "@happymorse/product-intelligence";
import { withTenantDatabase } from "@happymorse/database";
import { adminSteps, tenantSteps } from "./database-steps";
import { randomUUID } from "node:crypto";
import { inngest } from "./client";

export type FeedbackIntelligenceEvent = {
  workflowId: string;
  feedbackId: string;
  organizationId: string;
};

export type FeedbackReviewContinuationEvent = FeedbackIntelligenceEvent & { reviewId: string; dispatchId?: string };

class PipelineCancelled extends Error {
  constructor() {
    super("Feedback analysis was stopped.");
    this.name = "PipelineCancelled";
  }
}

type StepTools = { run: <T>(id: string, fn: () => Promise<T>) => Promise<unknown> };

// A cancelled pipeline is an expected outcome, not a failure: the step returns a marker instead of
// throwing, so Inngest does not spend retries (and backoff time) re-discovering the cancellation.
function cancellableStep(step: StepTools) {
  return async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const outcome = await step.run(id, async () => {
      try {
        return { cancelled: false as const, value: await fn() };
      } catch (error) {
        if (isFeedbackPipelineCancelledError(error)) return { cancelled: true as const };
        throw error;
      }
    }) as { cancelled: true } | { cancelled: false; value: T };
    if (outcome.cancelled) throw new PipelineCancelled();
    return outcome.value;
  };
}

export const feedbackIntelligenceWorkflow = inngest.createFunction(
  {
    id: "feedback-intelligence-pipeline",
    retries: 4,
    idempotency: "event.data.workflowId",
    throttle: { limit: 30, period: "1m", burst: 5, key: "event.data.organizationId" },
    concurrency: [
      { limit: 1, key: '"feedback-workspace-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/feedback.created" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as FeedbackIntelligenceEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const run = cancellableStep(step as unknown as StepTools);
    try {
      const started = await run("deterministic-preprocessing", () => startFeedbackPipeline(data.workflowId));
      if (started.alreadyFinished) return started;
      await run("feedback-analysis", () => analyzeFeedback(data.workflowId));
      await run("embedding-creation", () => createFeedbackEmbedding(data.workflowId));
      // Inngest concurrency limits apply to steps, not whole runs, so separate steps from different
      // feedback items interleave. Retrieval through graph projection must be one step: otherwise two
      // similar items can each search before the other is indexed and never find each other (or create
      // duplicate Opportunities). Every stage inside persists its result and DIE reuses completed runs,
      // so a retry resumes from the failed stage without paying for AI work again.
      const { result, reviewRequired } = await run("match-and-commit-exclusive", async () => {
        await retrieveFeedbackContext(data.workflowId);
        await matchFeedback(data.workflowId);
        await verifyFeedbackMatch(data.workflowId);
        await synthesizeOpportunity(data.workflowId);
        await evaluatePipelinePolicies(data.workflowId);
        const review = await createMatchReviewCheckpoint(data.workflowId);
        const committed = await commitFeedbackIntelligence(data.workflowId);
        if (review.required) {
          // Index feedback that is waiting for review so later, similar feedback can find it.
          await projectFeedbackGraph(data.workflowId, "review_graph_projection");
          return { result: committed, reviewRequired: true };
        }
        await refreshFeedbackOpportunity(data.workflowId);
        await projectFeedbackGraph(data.workflowId);
        return { result: committed, reviewRequired: false };
      });
      if (reviewRequired) return result;
      await run("workflow-completion", () => finishFeedbackPipeline(data.workflowId));
      await step.sendEvent("request-workspace-clustering", { name: "happymorse/workspace.clustering-requested", data: { organizationId: data.organizationId } });
      return result;
    } catch (error) {
      if (error instanceof PipelineCancelled || isFeedbackPipelineCancelledError(error)) return { cancelled: true };
      await withTenantDatabase(data.organizationId, () => failFeedbackPipeline(data.workflowId, error));
      throw error;
    }
  },
);

export const feedbackReviewContinuationWorkflow = inngest.createFunction(
  {
    id: "feedback-intelligence-review-continuation",
    retries: 4,
    // Keyed by dispatch rather than review so a PM can resume a continuation that exhausted its retries.
    // Every continuation step is idempotent through persisted pipeline stages.
    idempotency: "event.data.dispatchId",
    throttle: { limit: 30, period: "1m", burst: 5, key: "event.data.organizationId" },
    concurrency: [
      { limit: 1, key: '"feedback-workspace-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/feedback.review-resolved" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as FeedbackReviewContinuationEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const run = cancellableStep(step as unknown as StepTools);
    try {
      const resumed = await run("load-human-review-checkpoint", () => prepareFeedbackReviewContinuation(data.workflowId, data.reviewId));
      if (resumed.alreadyFinished) return resumed;
      await run("post-review-refresh-and-projection", async () => {
        await refreshFeedbackOpportunity(data.workflowId);
        return projectFeedbackGraph(data.workflowId);
      });
      const completed = await run("post-review-completion", () => finishFeedbackPipeline(data.workflowId));
      await step.sendEvent("request-workspace-clustering", { name: "happymorse/workspace.clustering-requested", data: { organizationId: data.organizationId } });
      return completed;
    } catch (error) {
      if (error instanceof PipelineCancelled || isFeedbackPipelineCancelledError(error)) return { cancelled: true };
      await withTenantDatabase(data.organizationId, () => failFeedbackPipeline(data.workflowId, error));
      throw error;
    }
  },
);

export const feedbackSemanticIndexWorkflow = inngest.createFunction(
  {
    id: "feedback-semantic-reindex",
    retries: 2,
    throttle: { limit: 60, period: "1m", burst: 10, key: "event.data.organizationId" },
    concurrency: [
      { limit: 2, key: '"feedback-semantic-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/feedback.semantic-index-requested" },
  async ({ event, step }) => {
    const data = event.data as Pick<FeedbackIntelligenceEvent, "feedbackId" | "organizationId">;
    return tenantSteps(step, data.organizationId).run("feedback-semantic-index-only", () => processFeedbackSemanticIndex(data.feedbackId, data.organizationId));
  },
);

// Date-based reconsideration conditions depend only on time, so they are checked on a schedule
// rather than on every workspace read. Evidence-based conditions run when new evidence is attached.
export const decisionReconsiderationSweep = inngest.createFunction(
  { id: "decision-reconsideration-sweep", retries: 2, concurrency: { limit: 1 } },
  { cron: "0 * * * *" },
  async ({ step }) => adminSteps(step).run("evaluate-due-reconsiderations", () => evaluateDueReconsiderations()),
);

export async function enqueueFeedbackIntelligence(events: FeedbackIntelligenceEvent | FeedbackIntelligenceEvent[]) {
  const values = Array.isArray(events) ? events : [events];
  if (values.length === 0) return;
  await inngest.send(values.map((data) => ({
    name: "happymorse/feedback.created" as const,
    id: `feedback-pipeline-${data.workflowId}`,
    data,
  })));
}

export async function enqueueFeedbackReviewContinuation(data: FeedbackReviewContinuationEvent) {
  const dispatchId = data.dispatchId ?? randomUUID();
  await inngest.send({
    name: "happymorse/feedback.review-resolved" as const,
    id: `feedback-review-continuation-${data.reviewId}-${dispatchId}`,
    data: { ...data, dispatchId },
  });
}

export async function enqueueFeedbackSemanticIndex(data: Pick<FeedbackIntelligenceEvent, "feedbackId" | "organizationId">) {
  await inngest.send({
    name: "happymorse/feedback.semantic-index-requested" as const,
    id: `feedback-semantic-index-${data.feedbackId}-${Date.now()}`,
    data,
  });
}

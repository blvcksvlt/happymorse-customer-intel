import { prepareProcessingRetries, processingRetryCandidates, reanalyzeFeedback, reclaimStalledPipelines } from "@happymorse/product-intelligence";
import { adminSteps } from "./database-steps";
import { enqueueFeedbackIntelligence } from "./feedback-intelligence";
import { inngest } from "./client";

// Work that failed (usually a model or provider that was not configured yet) is retried automatically
// with backoff, so PMs never need per-record "Retry indexing" buttons.
export const processingRetrySweep = inngest.createFunction(
  { id: "processing-retry-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "0 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    // Analysis that stopped mid-run (a worker that went away) is restarted first, so it does not sit
    // "Processing" for ever with nothing watching it.
    const restarted = await step.run("restart-stalled-analysis", async () => {
      let started = 0;
      for (const item of await reclaimStalledPipelines({ stalledMinutes: 30, limit: 25 })) {
        try {
          const result = await reanalyzeFeedback(item.feedbackId, { organizationId: item.organizationId, userId: "system", name: "Happy Morse" });
          if (result.mode !== "pipeline") continue;
          await enqueueFeedbackIntelligence({ workflowId: result.workflowId, feedbackId: result.feedbackId, organizationId: item.organizationId });
          started += 1;
        } catch { /* Left for the next sweep. */ }
      }
      return started;
    });
    const prepared = await step.run("prepare-due-retries", async () => prepareProcessingRetries(await processingRetryCandidates({ respectBackoff: true, limit: 100 })));
    const events = [
      ...prepared.feedback.map((item) => ({ name: "happymorse/feedback.semantic-index-requested" as const, data: { feedbackId: item.feedbackId, organizationId: item.organizationId } })),
      ...prepared.context.map((item) => ({ name: "happymorse/product-context.created" as const, data: { itemId: item.itemId, organizationId: item.organizationId } })),
    ];
    if (events.length) await step.sendEvent("dispatch-retries", events);
    return { restarted, feedback: prepared.feedback.length, context: prepared.context.length };
  },
);

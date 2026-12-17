import { processSourceDocument } from "@happymorse/product-intelligence";
import { tenantSteps } from "./database-steps";
import { inngest } from "./client";

export type SourceDocumentEvent = { documentId: string; organizationId: string };

// Splits one conversation into individual feedback items, then runs each through the normal pipeline.
export const sourceDocumentWorkflow = inngest.createFunction(
  {
    id: "source-document-extraction",
    retries: 3,
    concurrency: [
      { limit: 2, key: '"source-documents-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/source-document.received" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as SourceDocumentEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const processed = await step.run("extract-feedback-items", () => processSourceDocument(data.documentId));
    const queued = processed.feedback.filter((item) => item.shouldEnqueue);
    if (queued.length) {
      await step.sendEvent("analyze-extracted-feedback", queued.map((item) => ({
        name: "happymorse/feedback.created" as const,
        id: `feedback-pipeline-${item.workflowId}`,
        data: { workflowId: item.workflowId, feedbackId: item.feedbackId, organizationId: data.organizationId },
      })));
    }
    return { extracted: processed.feedback.length, queued: queued.length };
  },
);

export async function enqueueSourceDocument(data: SourceDocumentEvent) {
  await inngest.send({ name: "happymorse/source-document.received", data });
}

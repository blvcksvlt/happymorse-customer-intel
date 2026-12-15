import { beginLinearSync, connectedOrganizations, failLinearSyncDispatch, finishLinearSemanticSync, requestLinearSync, syncLinearConnection } from "@happymorse/integrations";
import { adminSteps, tenantSteps } from "./database-steps";
import { randomUUID } from "node:crypto";
import { failProductContextItem, processProductContextItem } from "@happymorse/product-intelligence";
import { inngest } from "./client";

const indexingBatchSize = 10;

export type LinearSyncEvent = { connectionId: string; organizationId: string; source: "oauth" | "manual" | "webhook"; runId: string };

export const linearSyncWorkflow = inngest.createFunction(
  {
    id: "linear-product-context-sync",
    retries: 4,
    idempotency: "event.data.runId",
    throttle: { limit: 6, period: "1m", burst: 1, key: "event.data.connectionId" },
    concurrency: { limit: 1, key: '"linear-sync-" + event.data.connectionId', scope: "env" },
  },
  { event: "happymorse/linear.sync-requested" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as LinearSyncEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    if (!data.runId) return { status: "superseded", reason: "This legacy sync has no run ID. Start a new sync from Integrations." };
    const synced = await step.run("sync-linear-workspace-v2", () => syncLinearConnection(data.connectionId, data.organizationId, data.runId));
    type Projection = Awaited<ReturnType<typeof processProductContextItem>>;
    const projected: Projection[] = [];
    const itemIds = synced.itemsFound === 0 ? [] : synced.itemIds;
    // Items are indexed in batches so large workspaces stay well under Inngest's per-run step limit.
    for (let index = 0; index < itemIds.length; index += indexingBatchSize) {
      const batch = itemIds.slice(index, index + indexingBatchSize);
      const results = await step.run(`index-linear-work-batch-${index / indexingBatchSize}`, async () => {
        const batchResults: Projection[] = [];
        for (const itemId of batch) {
          try {
            batchResults.push(await processProductContextItem(itemId, data.organizationId));
          } catch {
            const error = "Canonical Linear work is saved, but semantic indexing failed. Retry indexing from Product Context.";
            try { await failProductContextItem(itemId, data.organizationId, new Error(error)); } catch { /* Canonical Linear work remains saved. */ }
            batchResults.push({ itemId, status: "failed" as const, code: "SEMANTIC_INDEX_FAILED", error });
          }
        }
        return batchResults;
      });
      projected.push(...(results as Projection[]));
    }
    const failedItems = projected.flatMap((result) => result.status !== "failed" ? [] : [{
      itemId: result.itemId,
      reason: "error" in result ? result.error : "Semantic indexing failed and can be retried.",
    }]);
    const completion = await step.run("finish-linear-semantic-indexing-v2", () => finishLinearSemanticSync(data.connectionId, data.organizationId, {
      ...synced, itemsIndexed: projected.filter((result) => result.status === "complete").length, indexingFailures: failedItems.length, failedItems,
    }));
    return { ...completion, source: data.source };
  },
);

// Linear webhooks can be missed (a tunnel restarts, a delivery is rejected as too old), and until now
// nothing brought a workspace back in step. This hourly sweep re-syncs every connected workspace, so
// Linear work is at most an hour stale even when no webhook arrives.
export const linearSweepWorkflow = inngest.createFunction(
  { id: "linear-sync-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "1 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const organizations = await step.run("find-linear-workspaces", async () => (await connectedOrganizations("linear")).map((row) => row.organizationId));
    let requested = 0;
    for (const organizationId of organizations) {
      const queued = await step.run(`sync-${organizationId}`, async () => {
        try {
          const sync = await requestLinearSync(organizationId);
          if (sync.alreadyQueued) return false;
          await enqueueLinearSync({ connectionId: sync.connectionId, organizationId: sync.organizationId, source: "manual" });
          return true;
        } catch {
          // A workspace that needs reconnecting must not stop the others from syncing.
          return false;
        }
      });
      if (queued) requested += 1;
    }
    return { workspaces: organizations.length, requested };
  },
);

export async function enqueueLinearSync(data: Omit<LinearSyncEvent, "runId">) {
  const runId = randomUUID();
  await beginLinearSync(data.connectionId, data.organizationId, runId);
  try { await inngest.send({
    name: "happymorse/linear.sync-requested" as const,
    id: `linear-sync-${runId}`,
    data: { ...data, runId },
  }); } catch (error) {
    await failLinearSyncDispatch(data.connectionId, data.organizationId, error, runId);
    throw error;
  }
}

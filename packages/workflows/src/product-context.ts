import { failProductContextItem, indexProductArea, processProductContextItem } from "@happymorse/product-intelligence";
import { withTenantDatabase } from "@happymorse/database";
import { tenantSteps } from "./database-steps";
import { inngest } from "./client";

export type ProductContextEvent = { itemId?: string; areaId?: string; organizationId: string };

export const productContextWorkflow = inngest.createFunction(
  {
    id: "product-context-projection",
    retries: 4,
    throttle: { limit: 60, period: "1m", burst: 10, key: "event.data.organizationId" },
    concurrency: [
      { limit: 2, key: '"product-context-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/product-context.created" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as ProductContextEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const areaId = data.areaId;
    if (areaId) return step.run("project-product-area", () => indexProductArea({ organizationId: data.organizationId, areaId }));
    const itemId = data.itemId;
    if (!itemId) return { status: "failed", error: "No Product Context entity was supplied for indexing." };
    try {
      return await step.run("embed-and-project-product-context", () => processProductContextItem(itemId, data.organizationId));
    } catch (error) {
      await withTenantDatabase(data.organizationId, () => failProductContextItem(itemId, data.organizationId, error));
      throw error;
    }
  },
);

export async function enqueueProductContext(events: ProductContextEvent | ProductContextEvent[]) {
  const values = Array.isArray(events) ? events : [events];
  if (values.length === 0) return;
  await inngest.send(values.map((data) => ({
    name: "happymorse/product-context.created" as const,
    id: `product-context-${data.itemId ?? data.areaId}-${Date.now()}`,
    data,
  })));
}

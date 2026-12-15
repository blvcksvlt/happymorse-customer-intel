import { runWorkspaceClustering, workspacesNeedingClustering } from "@happymorse/product-intelligence";
import { adminSteps, tenantSteps } from "./database-steps";
import { inngest } from "./client";

type WorkspaceClusteringEvent = { organizationId: string };

export const workspaceClusteringWorkflow = inngest.createFunction(
  {
    id: "workspace-feedback-clustering",
    retries: 2,
    // Waits for a burst of processed feedback (e.g. a CSV import) to settle, then clusters once.
    debounce: { key: "event.data.organizationId", period: "90s", timeout: "10m" },
    // Shares the workspace key with the feedback pipeline so clustering never interleaves with matching.
    concurrency: [
      { limit: 1, key: '"feedback-workspace-" + event.data.organizationId', scope: "env" },
      { limit: 5, key: '"die-execution"', scope: "env" },
    ],
  },
  { event: "happymorse/workspace.clustering-requested" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as WorkspaceClusteringEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const stats = await step.run("cluster-unassigned-feedback", () => runWorkspaceClustering(data.organizationId));
    if (stats.more) {
      await step.sendEvent("continue-clustering", { name: "happymorse/workspace.clustering-requested", data: { organizationId: data.organizationId } });
    }
    return stats;
  },
);

// Safety net: workspaces with unassigned feedback are clustered at least hourly.
export const clusteringSweepWorkflow = inngest.createFunction(
  { id: "workspace-clustering-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "2 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const organizations = await step.run("find-workspaces-with-unassigned-feedback", () => workspacesNeedingClustering());
    if (organizations.length) {
      await step.sendEvent("request-clustering", organizations.map((organizationId) => ({ name: "happymorse/workspace.clustering-requested" as const, data: { organizationId } })));
    }
    return { requested: organizations.length };
  },
);

export async function enqueueWorkspaceClustering(organizationId: string) {
  await inngest.send({ name: "happymorse/workspace.clustering-requested", data: { organizationId } });
}

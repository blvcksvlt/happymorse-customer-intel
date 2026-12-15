import { connectedOrganizations, jiraSyncIsDue, refreshJiraWebhooksIfDue, syncJiraConnection } from "@happymorse/integrations";
import { adminSteps, tenantSteps } from "./database-steps";
import { inngest } from "./client";

type JiraSyncEvent = { organizationId: string };

// Jira issues flow in as existing work. Changed issues are re-indexed so new feedback can match them.
export const jiraSyncWorkflow = inngest.createFunction(
  {
    id: "jira-sync",
    retries: 2,
    debounce: { key: "event.data.organizationId", period: "30s", timeout: "5m" },
    concurrency: { limit: 1, key: "event.data.organizationId" },
  },
  { event: "happymorse/jira.sync-requested" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as JiraSyncEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const result = await step.run("sync-jira-issues", () => syncJiraConnection(data.organizationId));
    if (result.changedItemIds.length) {
      await step.sendEvent("index-changed-work", result.changedItemIds.map((itemId) => ({ name: "happymorse/product-context.created" as const, data: { itemId, organizationId: data.organizationId } })));
    }
    if (result.more) await step.sendEvent("continue-jira-sync", { name: "happymorse/jira.sync-requested", data: { organizationId: data.organizationId } });
    return { itemsFound: result.itemsFound, changed: result.changedItemIds.length, more: result.more };
  },
);

// Webhooks deliver changes as they happen. This hourly job keeps them registered (Jira expires them after
// 30 days), reconciles daily when webhooks are live, and syncs hourly where they can't be used.
export const jiraSweepWorkflow = inngest.createFunction(
  { id: "jira-sync-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "1 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const organizations = await step.run("find-jira-workspaces", async () => (await connectedOrganizations("jira")).map((row) => row.organizationId));
    const due: string[] = [];
    for (const organizationId of organizations) {
      const needsSync = await step.run(`maintain-${organizationId}`, async () => {
        await refreshJiraWebhooksIfDue(organizationId).catch(() => undefined);
        return jiraSyncIsDue(organizationId);
      });
      if (needsSync) due.push(organizationId);
    }
    if (due.length) await step.sendEvent("request-jira-sync", due.map((organizationId) => ({ name: "happymorse/jira.sync-requested" as const, data: { organizationId } })));
    return { workspaces: organizations.length, synced: due.length };
  },
);

export async function enqueueJiraSync(organizationId: string) {
  await inngest.send({ name: "happymorse/jira.sync-requested", data: { organizationId } });
}

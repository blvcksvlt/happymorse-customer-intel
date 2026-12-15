import { connectedIntercomOrganizations, fetchIntercomConversations, finishIntercomSync, getIntercomConnection } from "@happymorse/integrations";
import { adminSteps, tenantSteps } from "./database-steps";
import { processSourceDocument, upsertSourceDocument } from "@happymorse/product-intelligence";
import { inngest } from "./client";

type IntercomSyncEvent = { organizationId: string };
export type SourceDocumentEvent = { documentId: string; organizationId: string };

export const intercomSyncWorkflow = inngest.createFunction(
  {
    id: "intercom-conversation-sync",
    retries: 3,
    debounce: { key: "event.data.organizationId", period: "60s", timeout: "5m" },
    concurrency: { limit: 1, key: '"intercom-sync-" + event.data.organizationId', scope: "env" },
  },
  { event: "happymorse/intercom.sync-requested" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as IntercomSyncEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const connection = await step.run("load-intercom-connection", async () => {
      const found = await getIntercomConnection(data.organizationId);
      return found && found.status === "connected" ? { id: found.id } : null;
    });
    if (!connection) return { skipped: "Intercom is not connected" };
    const fetched = await step.run("fetch-closed-conversations", () => fetchIntercomConversations(connection.id, data.organizationId));
    const documentIds = await step.run("store-source-documents", async () => {
      const ids: string[] = [];
      for (const document of fetched.documents) {
        const stored = await upsertSourceDocument({
          organizationId: data.organizationId, provider: "intercom", externalId: document.externalId, title: document.title, url: document.url,
          transcript: document.transcript, customerName: document.customerName, company: document.company, occurredAt: document.occurredAt,
          arr: document.arr, plan: document.plan, actor: { userId: fetched.connectedByUserId, name: "Intercom sync" },
        });
        if (stored.changed) ids.push(stored.documentId);
      }
      return ids;
    });
    if (documentIds.length) {
      await step.sendEvent("split-conversations", documentIds.map((documentId) => ({ name: "happymorse/source-document.received" as const, data: { documentId, organizationId: data.organizationId } })));
    }
    await step.run("finish-intercom-sync", () => finishIntercomSync({
      connectionId: fetched.connectionId, organizationId: data.organizationId, startedAt: fetched.startedAt, nextCursor: fetched.nextCursor, imported: documentIds.length,
    }));
    if (fetched.nextCursor) await step.sendEvent("continue-intercom-sync", { name: "happymorse/intercom.sync-requested", data: { organizationId: data.organizationId } });
    return { conversations: fetched.documents.length, newOrChanged: documentIds.length, more: Boolean(fetched.nextCursor) };
  },
);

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

// Hourly pull for connected workspaces, in case webhooks are not configured.
export const intercomSweepWorkflow = inngest.createFunction(
  { id: "intercom-sync-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "1 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const organizations = await step.run("find-connected-intercom-workspaces", () => connectedIntercomOrganizations());
    if (organizations.length) {
      await step.sendEvent("request-intercom-sync", organizations.map((organizationId) => ({ name: "happymorse/intercom.sync-requested" as const, data: { organizationId } })));
    }
    return { requested: organizations.length };
  },
);

export async function enqueueIntercomSync(organizationId: string) {
  await inngest.send({ name: "happymorse/intercom.sync-requested", data: { organizationId } });
}

export async function enqueueSourceDocument(data: SourceDocumentEvent) {
  await inngest.send({ name: "happymorse/source-document.received", data });
}

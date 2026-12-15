import { connectedOrganizations, fetchSlackFeedback, postSlackMessage } from "@happymorse/integrations";
import { adminSteps, tenantSteps } from "./database-steps";
import { getWorkspaceSnapshot, upsertSourceDocument } from "@happymorse/product-intelligence";
import { inngest } from "./client";

type SlackEvent = { organizationId: string };

// Messages in the chosen feedback channels become source documents, which are split into feedback.
export const slackSyncWorkflow = inngest.createFunction(
  {
    id: "slack-feedback-sync",
    retries: 2,
    debounce: { key: "event.data.organizationId", period: "60s", timeout: "10m" },
    concurrency: { limit: 1, key: "event.data.organizationId" },
  },
  { event: "happymorse/slack.sync-requested" },
  async ({ event, step: inngestStep }) => {
    const data = event.data as SlackEvent;
    const step = tenantSteps(inngestStep, data.organizationId);
    const fetched = await step.run("fetch-slack-messages", () => fetchSlackFeedback(data.organizationId));
    const documentIds = await step.run("store-slack-messages", async () => {
      const ids: string[] = [];
      for (const document of fetched.documents) {
        const stored = await upsertSourceDocument({
          organizationId: data.organizationId, provider: "slack", externalId: document.externalId, title: document.title, url: document.url,
          transcript: document.transcript, customerName: document.customerName, company: document.company, occurredAt: document.occurredAt,
          actor: { userId: fetched.connectedByUserId, name: "Slack sync" },
        });
        if (stored.changed) ids.push(stored.documentId);
      }
      return ids;
    });
    if (documentIds.length) {
      await step.sendEvent("split-slack-messages", documentIds.map((documentId) => ({ name: "happymorse/source-document.received" as const, data: { documentId, organizationId: data.organizationId } })));
    }
    return { messages: fetched.documents.length, newOrChanged: documentIds.length };
  },
);

export const slackSweepWorkflow = inngest.createFunction(
  { id: "slack-feedback-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "1 * * * *" },
  async ({ step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const organizations = await step.run("find-slack-workspaces", async () => (await connectedOrganizations("slack"))
      .filter((row) => Array.isArray(row.metadata.feedbackChannelIds) && row.metadata.feedbackChannelIds.length > 0).map((row) => row.organizationId));
    if (organizations.length) await step.sendEvent("request-slack-sync", organizations.map((organizationId) => ({ name: "happymorse/slack.sync-requested" as const, data: { organizationId } })));
    return { requested: organizations.length };
  },
);

// The weekly digest: the decisions that need the PM, most important first, with a link back.
export async function buildSlackDigest(organizationId: string) {
  const snapshot = await getWorkspaceSnapshot(organizationId);
  const cards = snapshot.decisionCards.slice(0, 6);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? "";
  const heading = cards.length === 0
    ? "Nothing needs a decision this week."
    : `${snapshot.decisionCards.length} ${snapshot.decisionCards.length === 1 ? "decision needs" : "decisions need"} you this week`;
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: "Happy Morse — this week's decisions" } },
    { type: "section", text: { type: "mrkdwn", text: `*${heading}*` } },
    ...cards.map((card) => ({ type: "section", text: { type: "mrkdwn", text: `*${card.badge}* · ${card.question}\n${card.summary.slice(0, 280)}` } })),
    ...(appUrl ? [{ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open Decision Inbox" }, url: `${appUrl}/home?section=Decision%20Inbox`, style: "primary" }] }] : []),
  ];
  return { text: heading, blocks };
}

export const slackDigestWorkflow = inngest.createFunction(
  { id: "slack-weekly-digest", retries: 2, concurrency: { limit: 2 } },
  [{ cron: "TZ=UTC 0 9 * * 1" }, { event: "happymorse/slack.digest-requested" }],
  async ({ event, step: inngestStep }) => {
    const step = adminSteps(inngestStep);
    const requested = (event?.data as SlackEvent | undefined)?.organizationId;
    const organizations = requested ? [requested] : await step.run("find-digest-workspaces", async () => (await connectedOrganizations("slack"))
      .filter((row) => typeof row.metadata.digestChannelId === "string" && row.metadata.digestChannelId).map((row) => row.organizationId));
    let posted = 0;
    for (const organizationId of organizations) {
      await step.run(`post-digest-${organizationId}`, async () => postSlackMessage(organizationId, await buildSlackDigest(organizationId)));
      posted += 1;
    }
    return { posted };
  },
);

export async function enqueueSlackSync(organizationId: string) {
  await inngest.send({ name: "happymorse/slack.sync-requested", data: { organizationId } });
}

export async function enqueueSlackDigest(organizationId: string) {
  await inngest.send({ name: "happymorse/slack.digest-requested", data: { organizationId } });
}

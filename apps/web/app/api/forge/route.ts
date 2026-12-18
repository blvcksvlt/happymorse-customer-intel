import { getDatabase, schema, withTenantDatabase } from "@happymorse/database";
import { consumeRateLimit } from "@happymorse/database/security";
import { cloneWorkspaceData } from "@happymorse/database/workspace-clone";
import {
  attachBacklogToJira,
  demoBacklogWithoutIssues,
  existingJiraIssueForProblem,
  getJiraIssueEvidence,
  getProblemWithEvidence,
  jiraFeedbackRows,
  jiraFeedbackSchema,
  jiraIssueSchema,
  listUnplannedProblems,
  markAtlassianSite,
  markJiraIssuesDeleted,
  recordJiraIssueForProblem,
  registerAtlassianSite,
  syncJiraIssues,
} from "@happymorse/integrations";
import { assertDeliveryApproved, buildDeliveryPlan, feedbackInputSchema, getWorkspaceSnapshot, importFeedback, workflowActionSchema } from "@happymorse/product-intelligence";
import { acknowledgeDecisionChallenge, challengeActionSchema, runDecisionChallenge } from "@happymorse/challenge";
import { productFailure, runProductAction } from "@/lib/product-actions";
import { enqueueFeedbackIntelligence, enqueueProductContext, enqueueWorkspaceClustering } from "@happymorse/workflows";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ForgeAuthError, verifyForgeInvocation, type ForgeInvocation } from "@/lib/forge-auth";
import { signDownload } from "@/lib/download-links";

// The API behind the Happy Morse Forge app (forge/ in this repository). Every call carries a Forge
// invocation token; the Jira site it names selects the workspace, so one site can never read
// another's data. The Forge app scores and ranks issues itself; this route stores Jira issues as
// existing work, runs the feedback pipeline, and returns raw evidence.
export const maxDuration = 300;

function isHttps(value: string) {
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}
const siteUrlSchema = z.union([z.literal(""), z.string().trim().refine(isHttps, "Use an https URL")]).default("");

const operationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("install"), siteUrl: siteUrlSchema }),
  z.object({ operation: z.literal("status") }),
  z.object({
    operation: z.literal("backlog-sync"),
    siteUrl: siteUrlSchema,
    issues: z.array(jiraIssueSchema).max(100),
    deletedIssueIds: z.array(z.string().trim().min(1).max(100)).max(100).optional().default([]),
  }),
  z.object({ operation: z.literal("issue-evidence"), issueIds: z.array(z.string().trim().min(1).max(100)).min(1).max(200) }),
  z.object({ operation: z.literal("unplanned-problems"), limit: z.number().int().min(1).max(30).optional().default(15) }),
  z.object({ operation: z.literal("problem"), opportunityId: z.string().uuid() }),
  z.object({ operation: z.literal("problem-issue"), opportunityId: z.string().uuid() }),
  z.object({ operation: z.literal("problem-issue-created"), opportunityId: z.string().uuid(), siteUrl: siteUrlSchema, issue: jiraIssueSchema }),
  z.object({ operation: z.literal("demo-load") }),
  z.object({
    operation: z.literal("demo-attach"),
    siteUrl: siteUrlSchema,
    links: z.array(z.object({ itemId: z.string().uuid(), issue: jiraIssueSchema })).max(100),
  }),
  z.object({ operation: z.literal("import-feedback"), rows: z.array(feedbackInputSchema).min(1).max(500) }),
  // The full Happy Morse workspace, shown in the Jira app's pages.
  z.object({ operation: z.literal("snapshot") }),
  z.object({ operation: z.literal("action"), action: workflowActionSchema }),
  z.object({ operation: z.literal("challenge"), challenge: challengeActionSchema }),
  z.object({ operation: z.literal("delivery-plan"), entityType: z.enum(["opportunity", "artifact"]), entityId: z.string().uuid() }),
  z.object({
    operation: z.literal("delivery-published"),
    siteUrl: siteUrlSchema,
    entityType: z.enum(["opportunity", "artifact"]),
    entityId: z.string().uuid(),
    parent: jiraIssueSchema,
    children: z.array(jiraIssueSchema).max(25).optional().default([]),
  }),
  // A short-lived link to download one document as Markdown or Word.
  z.object({ operation: z.literal("artifact-download"), artifactId: z.string().uuid(), format: z.enum(["md", "doc", "pdf"]) }),
  // Customer reports that arrived in Jira: Service Management requests and "Customer feedback" issues.
  z.object({ operation: z.literal("feedback-intake"), items: z.array(jiraFeedbackSchema).min(1).max(50) }),
]);

// Who is acting, as the Jira app saw them. Admin means a Jira administrator, the same rights a
// workspace admin has in the web app (deciding, moving evidence, sending work).
const userSchema = z.object({
  user: z.object({ name: z.string().trim().max(200).optional().default(""), admin: z.boolean().optional().default(false) }).optional(),
});

function actorFor(invocation: ForgeInvocation, organizationId: string, user?: { name: string; admin: boolean }) {
  return {
    organizationId,
    userId: invocation.accountId ? `atlassian:${invocation.accountId}` : "atlassian:app",
    name: user?.name || (invocation.accountId ? "Jira user" : "Happy Morse for Jira"),
    // App events (no person) act for the site, like a scheduled sync in the web app.
    role: !invocation.accountId || user?.admin ? "org:admin" : "org:member",
  };
}

async function queueProductContext(organizationId: string, itemIds: string[], areaIds: string[] = []) {
  const events = [
    ...itemIds.map((itemId) => ({ itemId, organizationId })),
    ...areaIds.map((areaId) => ({ areaId, organizationId })),
  ];
  if (events.length === 0) return true;
  try {
    await enqueueProductContext(events);
    return true;
  } catch {
    return false;
  }
}

async function workspaceStatus(organizationId: string) {
  const db = getDatabase();
  const [feedback] = await db.select({ value: count() }).from(schema.feedback).where(and(eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt)));
  const [pending] = await db.select({ value: count() }).from(schema.feedback).where(and(
    eq(schema.feedback.organizationId, organizationId), isNull(schema.feedback.deletedAt), sql`${schema.feedback.analysisStatus} in ('pending', 'processing')`,
  ));
  const [problems] = await db.select({ value: count() }).from(schema.opportunities).where(and(
    eq(schema.opportunities.organizationId, organizationId), isNull(schema.opportunities.mergedIntoOpportunityId), sql`${schema.opportunities.feedbackCount} > 0`,
  ));
  const [issues] = await db.select({ value: count() }).from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.source, "jira"),
  ));
  return { feedback: feedback?.value ?? 0, analyzing: pending?.value ?? 0, problems: problems?.value ?? 0, jiraIssues: issues?.value ?? 0 };
}

export async function POST(request: Request) {
  let invocation: ForgeInvocation;
  try {
    invocation = await verifyForgeInvocation(request);
  } catch (error) {
    if (error instanceof ForgeAuthError) return NextResponse.json({ error: "This request did not come from the Happy Morse Forge app." }, { status: 401 });
    console.error("Forge authentication failed:", error);
    return NextResponse.json({ error: "Happy Morse could not check this request. Try again." }, { status: 500 });
  }
  try {
    const rate = await consumeRateLimit({ scope: "forge-minute", identifier: invocation.cloudId, limit: 240, windowMs: 60_000 });
    if (!rate.allowed) return NextResponse.json({ error: "Too many requests from this site. Try again in a minute." }, { status: 429 });
    const body = await request.json();
    const action = operationSchema.parse(body);
    const { user } = userSchema.parse(body);
    const site = await registerAtlassianSite({
      cloudId: invocation.cloudId, installationId: invocation.installationId, appEnvironment: invocation.environment,
      siteUrl: "siteUrl" in action && action.siteUrl ? action.siteUrl : null,
    });
    const organizationId = site.organizationId;
    const actor = actorFor(invocation, organizationId, user);
    const siteUrl = site.siteUrl ?? "";

    switch (action.operation) {
      case "install":
      case "status":
        return NextResponse.json({
          workspace: organizationId,
          demoLoaded: Boolean(site.demoLoadedAt),
          lastBacklogSyncAt: site.lastBacklogSyncAt?.toISOString() ?? null,
          ...await withTenantDatabase(organizationId, () => workspaceStatus(organizationId)),
        });
      case "backlog-sync": {
        const result = await withTenantDatabase(organizationId, async () => {
          const synced = await syncJiraIssues(action.issues, actor, siteUrl);
          const deleted = await markJiraIssuesDeleted(organizationId, action.deletedIssueIds);
          return { ...synced, deleted };
        });
        const queued = await queueProductContext(organizationId, result.indexItemIds, result.indexAreaIds);
        await markAtlassianSite(invocation.cloudId, { lastBacklogSyncAt: new Date() });
        return NextResponse.json({ saved: result.saved, failed: result.failed, deleted: result.deleted, indexing: result.indexItemIds.length, queued });
      }
      case "issue-evidence":
        return NextResponse.json({ issues: await withTenantDatabase(organizationId, () => getJiraIssueEvidence(organizationId, action.issueIds)) });
      case "unplanned-problems":
        return NextResponse.json({ problems: await withTenantDatabase(organizationId, () => listUnplannedProblems(organizationId, action.limit)) });
      case "problem":
        return NextResponse.json(await withTenantDatabase(organizationId, () => getProblemWithEvidence(organizationId, action.opportunityId)));
      case "problem-issue":
        return NextResponse.json({ issue: await withTenantDatabase(organizationId, () => existingJiraIssueForProblem(organizationId, action.opportunityId)) });
      case "problem-issue-created": {
        const result = await withTenantDatabase(organizationId, () => recordJiraIssueForProblem({ actor, opportunityId: action.opportunityId, issue: action.issue, siteUrl }));
        await queueProductContext(organizationId, result.indexItemIds);
        return NextResponse.json({ contextItemId: result.contextItemId });
      }
      case "demo-load": {
        // Copies the processed demo workspace once per site, so judges see ranked work at once instead
        // of waiting for the AI pipeline. A site that already has feedback is never overwritten.
        const template = (process.env.FORGE_DEMO_TEMPLATE_ORGANIZATION_ID || process.env.DEMO_ORGANIZATION_ID)?.trim();
        if (!template) return NextResponse.json({ error: "Demo data is not set up on this Happy Morse server." }, { status: 409 });
        const status = await withTenantDatabase(organizationId, () => workspaceStatus(organizationId));
        let copied = false;
        if (status.feedback === 0) {
          await cloneWorkspaceData(template, organizationId);
          await markAtlassianSite(invocation.cloudId, { demoLoadedAt: new Date() });
          copied = true;
        }
        const backlog = await withTenantDatabase(organizationId, () => demoBacklogWithoutIssues(organizationId));
        return NextResponse.json({ copied, backlog });
      }
      case "demo-attach": {
        const attached = await withTenantDatabase(organizationId, () => attachBacklogToJira(organizationId, action.links, siteUrl));
        return NextResponse.json({ attached });
      }
      case "import-feedback": {
        const results = await withTenantDatabase(organizationId, () => importFeedback(action.rows, actor));
        const stored = results.filter((result) => !result.rejected && result.shouldEnqueue !== false);
        let queued = true;
        try {
          await enqueueFeedbackIntelligence(stored.map((result) => ({ workflowId: result.workflowId!, feedbackId: result.feedbackId!, organizationId })));
          await enqueueWorkspaceClustering(organizationId);
        } catch {
          queued = false;
        }
        return NextResponse.json({
          imported: results.filter((result) => !result.rejected).length,
          rejected: results.filter((result) => result.rejected).map((result) => ({ row: result.index + 2, error: "error" in result ? result.error : "Rejected" })),
          queued,
        }, { status: 202 });
      }
      case "snapshot":
        return NextResponse.json(await withTenantDatabase(organizationId, () => getWorkspaceSnapshot(organizationId)));
      case "action":
        return await runProductAction(action.action, actor, { requireChallenge: false });
      case "challenge": {
        if (actor.role !== "org:admin") return NextResponse.json({ error: "Only a Jira administrator can decide on customer problems." }, { status: 403 });
        const challenge = action.challenge;
        return await withTenantDatabase(organizationId, async () => {
          if (challenge.action === "acknowledge") return NextResponse.json(await acknowledgeDecisionChallenge(challenge.challengeId, actor));
          const rate = await consumeRateLimit({ scope: "decision-challenge-minute", identifier: `${organizationId}:${actor.userId}`, limit: 10, windowMs: 60_000 });
          if (!rate.allowed) return NextResponse.json({ error: "Too many challenges at once. Try again in a minute." }, { status: 429 });
          return NextResponse.json(await runDecisionChallenge(challenge.opportunityId, actor));
        });
      }
      case "delivery-plan": {
        if (actor.role !== "org:admin") return NextResponse.json({ error: "Only a Jira administrator can send work to Jira." }, { status: 403 });
        return NextResponse.json(await withTenantDatabase(organizationId, async () => {
          await assertDeliveryApproved(organizationId, action.entityType, action.entityId);
          return buildDeliveryPlan({ organizationId, entityType: action.entityType, entityId: action.entityId });
        }));
      }
      case "delivery-published": {
        if (actor.role !== "org:admin") return NextResponse.json({ error: "Only a Jira administrator can send work to Jira." }, { status: 403 });
        const result = await withTenantDatabase(organizationId, async () => {
          const { opportunityId } = await assertDeliveryApproved(organizationId, action.entityType, action.entityId);
          const parent = await recordJiraIssueForProblem({ actor, opportunityId, issue: action.parent, siteUrl });
          const children = action.children.length ? await syncJiraIssues(action.children, actor, siteUrl) : { indexItemIds: [] as string[], indexAreaIds: [] as string[] };
          return { contextItemId: parent.contextItemId, indexItemIds: [...parent.indexItemIds, ...children.indexItemIds], indexAreaIds: children.indexAreaIds };
        });
        await queueProductContext(organizationId, result.indexItemIds, result.indexAreaIds);
        return NextResponse.json({ contextItemId: result.contextItemId }, { status: 201 });
      }
      case "artifact-download": {
        const found = await withTenantDatabase(organizationId, async () => getDatabase().select({ id: schema.artifacts.id }).from(schema.artifacts)
          .where(and(eq(schema.artifacts.organizationId, organizationId), eq(schema.artifacts.id, action.artifactId))).limit(1));
        if (!found[0]) return NextResponse.json({ error: "This document no longer exists." }, { status: 404 });
        const origin = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") || new URL(request.url).origin;
        return NextResponse.json({ url: `${origin}/api/forge/download?t=${signDownload(organizationId, action.artifactId, action.format)}` });
      }
      case "feedback-intake":
        return await runProductAction({ action: "import-feedback", inputs: jiraFeedbackRows(action.items).map((row) => feedbackInputSchema.parse(row)) }, actor);
    }
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Some details are missing or not valid." }, { status: 400 });
    return productFailure(error);
  }
}

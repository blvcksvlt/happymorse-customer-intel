import { getDatabase, schema, withAdminDatabase } from "@happymorse/database";
import { getOpportunityEvidence, ingestProductContext, type ProductContextInput } from "@happymorse/product-intelligence";
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { linkWorkToOpportunity, recordExternalIssueState, type ExternalStateType } from "./publications";
import { evidenceDemand } from "./linear";

// Jira through the Happy Morse Forge app. Unlike Linear there is no OAuth connection here: the Forge
// app reads and writes Jira as itself and sends issues to these functions after the Forge invocation
// token is verified (apps/web/lib/forge-auth.ts). Each Jira site has its own workspace.

const provider = "jira" as const;

export const jiraIssueSchema = z.object({
  id: z.string().trim().min(1).max(100),
  key: z.string().trim().min(1).max(100),
  summary: z.string().trim().min(1).max(300),
  description: z.string().max(20_000).optional().default(""),
  issueType: z.string().trim().max(100).optional().default("Task"),
  status: z.string().trim().max(100).optional().default("To Do"),
  statusCategory: z.string().trim().max(50).optional().default("new"),
  projectKey: z.string().trim().max(100).optional().default(""),
  projectName: z.string().trim().max(200).optional().default(""),
  priority: z.string().trim().max(100).nullable().optional().default(null),
  labels: z.array(z.string().max(255)).max(50).optional().default([]),
  created: z.string().trim().optional().default(""),
  updated: z.string().trim().optional().default(""),
});
export type JiraIssue = z.infer<typeof jiraIssueSchema>;

export type ForgeActor = { organizationId: string; userId: string; name: string };

/** The workspace for a Jira site. Stable for the life of the site, so a reinstall keeps its data. */
export function organizationIdForCloud(cloudId: string) {
  return `atlassian:${cloudId}`;
}

export async function registerAtlassianSite(input: { cloudId: string; installationId?: string | null; appEnvironment?: string | null; siteUrl?: string | null }) {
  const organizationId = organizationIdForCloud(input.cloudId);
  return withAdminDatabase(async () => {
    const [site] = await getDatabase().insert(schema.atlassianSites).values({
      cloudId: input.cloudId, organizationId, installationId: input.installationId ?? null,
      appEnvironment: input.appEnvironment ?? null, siteUrl: input.siteUrl ?? null,
    }).onConflictDoUpdate({
      target: schema.atlassianSites.cloudId,
      set: {
        installationId: input.installationId ?? sql`${schema.atlassianSites.installationId}`,
        appEnvironment: input.appEnvironment ?? sql`${schema.atlassianSites.appEnvironment}`,
        siteUrl: input.siteUrl ?? sql`${schema.atlassianSites.siteUrl}`,
        updatedAt: new Date(),
      },
    }).returning();
    return site!;
  });
}

export async function markAtlassianSite(cloudId: string, values: { demoLoadedAt?: Date; lastBacklogSyncAt?: Date }) {
  await withAdminDatabase(() => getDatabase().update(schema.atlassianSites).set({ ...values, updatedAt: new Date() }).where(eq(schema.atlassianSites.cloudId, cloudId)));
}

function contextType(issueType: string): ProductContextInput["type"] {
  const normalized = issueType.toLowerCase();
  if (normalized.includes("bug")) return "known_bug";
  if (normalized.includes("epic") || normalized.includes("initiative")) return "roadmap_item";
  return "backlog_item";
}

export function jiraStateType(statusCategory: string): ExternalStateType {
  const normalized = statusCategory.toLowerCase();
  if (normalized === "done") return "completed";
  if (normalized === "indeterminate" || normalized.includes("progress")) return "started";
  return "unstarted";
}

function issueUrl(siteUrl: string, key: string) {
  return `${siteUrl.replace(/\/+$/, "")}/browse/${encodeURIComponent(key)}`;
}

function jiraMetadata(issue: JiraIssue) {
  return {
    identifier: issue.key,
    sourceType: "jira",
    jira: {
      id: issue.id, key: issue.key, projectKey: issue.projectKey, issueType: issue.issueType,
      status: issue.status, statusCategory: issue.statusCategory, priority: issue.priority, labels: issue.labels,
    },
  };
}

/**
 * Saves Jira issues as existing work (Product Backlog), the same way a Linear sync does. Returns the
 * items and areas whose text changed, which the caller queues for embedding and matching.
 */
export async function syncJiraIssues(issues: JiraIssue[], actor: ForgeActor, siteUrl: string) {
  const db = getDatabase();
  const indexItemIds: string[] = [];
  const indexAreaIds: string[] = [];
  const failed: Array<{ key: string; reason: string }> = [];
  let saved = 0;
  for (const issue of issues) {
    try {
      const description = issue.description.trim() || issue.summary;
      const result = await ingestProductContext({
        type: contextType(issue.issueType),
        title: issue.summary,
        description,
        status: issue.status,
        productAreaName: issue.projectName,
        source: provider,
        externalId: issue.id,
        url: siteUrl ? issueUrl(siteUrl, issue.key) : "",
        createdDate: issue.created,
        updatedDate: issue.updated,
      }, actor, provider);
      if (result.itemId) {
        await db.update(schema.productContextItems).set({
          metadata: sql`${schema.productContextItems.metadata} || ${JSON.stringify(jiraMetadata(issue))}::jsonb`,
        }).where(and(eq(schema.productContextItems.organizationId, actor.organizationId), eq(schema.productContextItems.id, result.itemId)));
        if (result.shouldIndex) indexItemIds.push(result.itemId);
      }
      if (result.areaId && result.kind === "product_area" && result.shouldIndex) indexAreaIds.push(result.areaId);
      await recordExternalIssueState({ organizationId: actor.organizationId, provider: "jira", externalId: issue.id, name: issue.status, type: jiraStateType(issue.statusCategory) });
      saved += 1;
    } catch (error) {
      failed.push({ key: issue.key, reason: error instanceof Error ? error.message.slice(0, 200) : "Could not be saved" });
    }
  }
  return { saved, failed, indexItemIds, indexAreaIds };
}

/** Marks Jira issues that no longer exist so they stop counting as planned work. */
export async function markJiraIssuesDeleted(organizationId: string, issueIds: string[]) {
  if (issueIds.length === 0) return 0;
  const result = await getDatabase().update(schema.productContextItems).set({ status: "Deleted", updatedAt: new Date() }).where(and(
    eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.source, provider), inArray(schema.productContextItems.externalId, issueIds),
  ));
  for (const id of issueIds) await recordExternalIssueState({ organizationId, provider: "jira", externalId: id, name: "Deleted", type: "deleted" });
  return result.rowCount ?? 0;
}

export type ForgeEvidence = {
  id: string;
  feedbackText: string;
  customerName: string;
  company: string;
  source: string;
  occurredAt: string;
  accountId: string | null;
  arr: number | null;
  currency: string | null;
  segment: string | null;
  severity: string | null;
  urgency: string | null;
  confidence: number | null;
  via: "direct" | "problem";
};

export type ForgeProblem = {
  id: string;
  title: string;
  problemStatement: string;
  summary: string;
  status: string;
  impactScore: number;
  trend: string;
  accountCount: number;
  totalArr: number;
  feedbackCount: number;
};

const maxQuote = 600;

function evidenceColumns() {
  return {
    id: schema.feedback.id,
    feedbackText: schema.feedback.feedbackText,
    customerName: schema.feedback.customerName,
    company: schema.feedback.company,
    source: schema.feedback.source,
    occurredAt: schema.feedback.occurredAt,
    accountId: schema.feedback.accountId,
    arr: schema.customerAccounts.arr,
    currency: schema.customerAccounts.currency,
    segment: schema.customerAccounts.segment,
    severity: schema.feedbackAnalyses.severity,
    urgency: schema.feedbackAnalyses.urgency,
    confidence: schema.feedbackAnalyses.confidence,
  };
}

type EvidenceRow = Omit<ForgeEvidence, "occurredAt" | "via"> & { occurredAt: Date };

function toEvidence(row: EvidenceRow, via: ForgeEvidence["via"]): ForgeEvidence {
  return {
    ...row,
    feedbackText: row.feedbackText.length > maxQuote ? `${row.feedbackText.slice(0, maxQuote)}…` : row.feedbackText,
    occurredAt: row.occurredAt.toISOString(),
    via,
  };
}

function toProblem(row: typeof schema.opportunities.$inferSelect): ForgeProblem {
  return {
    id: row.id, title: row.title, problemStatement: row.problemStatement, summary: row.summary, status: row.status,
    impactScore: row.impactScore, trend: row.trend, accountCount: row.accountCount, totalArr: row.totalArr, feedbackCount: row.feedbackCount,
  };
}

/**
 * The customer evidence behind each Jira issue: reports matched to the issue directly, plus reports in
 * customer problems linked to it. Raw rows only: the Forge app scores them itself with the shared
 * impact and evidence-health code.
 */
export async function getJiraIssueEvidence(organizationId: string, issueIds: string[]) {
  const db = getDatabase();
  const ids = [...new Set(issueIds)].slice(0, 200);
  if (ids.length === 0) return [];
  const items = await db.select().from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.source, provider), inArray(schema.productContextItems.externalId, ids),
  ));
  if (items.length === 0) return ids.map((issueId) => ({ issueId, contextItemId: null, evidence: [] as ForgeEvidence[], problems: [] as ForgeProblem[] }));
  const itemIds = items.map((item) => item.id);

  const direct = await db.select({ contextItemId: schema.feedbackProductContext.contextItemId, ...evidenceColumns() })
    .from(schema.feedbackProductContext)
    .innerJoin(schema.feedback, and(eq(schema.feedback.id, schema.feedbackProductContext.feedbackId), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.customerAccounts, eq(schema.customerAccounts.id, schema.feedback.accountId))
    .where(and(eq(schema.feedbackProductContext.organizationId, organizationId), inArray(schema.feedbackProductContext.contextItemId, itemIds)));

  const links = await db.select({ contextItemId: schema.opportunityProductContext.contextItemId, opportunity: schema.opportunities })
    .from(schema.opportunityProductContext)
    .innerJoin(schema.opportunities, eq(schema.opportunities.id, schema.opportunityProductContext.opportunityId))
    .where(and(
      eq(schema.opportunityProductContext.organizationId, organizationId), inArray(schema.opportunityProductContext.contextItemId, itemIds),
      isNull(schema.opportunities.mergedIntoOpportunityId),
    ));
  const opportunityIds = [...new Set(links.map((link) => link.opportunity.id))];
  const viaProblems = opportunityIds.length === 0 ? [] : await db.select({ opportunityId: schema.opportunityFeedback.opportunityId, ...evidenceColumns() })
    .from(schema.opportunityFeedback)
    .innerJoin(schema.feedback, and(eq(schema.feedback.id, schema.opportunityFeedback.feedbackId), isNull(schema.feedback.deletedAt)))
    .leftJoin(schema.feedbackAnalyses, eq(schema.feedbackAnalyses.feedbackId, schema.feedback.id))
    .leftJoin(schema.customerAccounts, eq(schema.customerAccounts.id, schema.feedback.accountId))
    .where(and(eq(schema.opportunityFeedback.organizationId, organizationId), inArray(schema.opportunityFeedback.opportunityId, opportunityIds)));

  return ids.map((issueId) => {
    const item = items.find((candidate) => candidate.externalId === issueId);
    if (!item) return { issueId, contextItemId: null, evidence: [] as ForgeEvidence[], problems: [] as ForgeProblem[] };
    const evidence = new Map<string, ForgeEvidence>();
    for (const { contextItemId, ...row } of direct) if (contextItemId === item.id) evidence.set(row.id, toEvidence(row, "direct"));
    const problems = links.filter((link) => link.contextItemId === item.id).map((link) => link.opportunity);
    for (const { opportunityId, ...row } of viaProblems) {
      if (problems.some((problem) => problem.id === opportunityId) && !evidence.has(row.id)) evidence.set(row.id, toEvidence(row, "problem"));
    }
    return {
      issueId,
      contextItemId: item.id,
      evidence: [...evidence.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)),
      problems: problems.map(toProblem),
    };
  });
}

/** Customer problems with no Jira issue (or other work) linked yet, highest impact first, with their evidence. */
export async function listUnplannedProblems(organizationId: string, limit = 15) {
  const db = getDatabase();
  const linked = db.select({ id: schema.opportunityProductContext.opportunityId }).from(schema.opportunityProductContext)
    .where(eq(schema.opportunityProductContext.organizationId, organizationId));
  const rows = await db.select().from(schema.opportunities).where(and(
    eq(schema.opportunities.organizationId, organizationId),
    isNull(schema.opportunities.mergedIntoOpportunityId),
    notInArray(schema.opportunities.status, ["merged", "rejected"]),
    sql`${schema.opportunities.feedbackCount} > 0`,
    notInArray(schema.opportunities.id, linked),
  )).orderBy(desc(schema.opportunities.impactScore)).limit(Math.min(Math.max(limit, 1), 30));
  const problems = [];
  for (const row of rows) {
    const evidence = await getOpportunityEvidence(organizationId, row.id);
    problems.push({ problem: toProblem(row), evidence: evidence.map((item) => toEvidence({ ...item, confidence: item.confidence ?? null }, "problem")) });
  }
  return problems;
}

export async function getProblemWithEvidence(organizationId: string, opportunityId: string) {
  const [row] = await getDatabase().select().from(schema.opportunities)
    .where(and(eq(schema.opportunities.organizationId, organizationId), eq(schema.opportunities.id, opportunityId))).limit(1);
  if (!row) throw new Error("That customer problem was not found.");
  const evidence = await getOpportunityEvidence(organizationId, row.id);
  return { problem: toProblem(row), evidence: evidence.map((item) => toEvidence({ ...item, confidence: item.confidence ?? null }, "problem")) };
}

/**
 * Records a Jira issue the Forge app created for a customer problem: the issue becomes existing work
 * linked to the problem, so later reports about it attach to the issue instead of a new problem. One
 * publication row per problem, so creating again is refused instead of making a duplicate.
 */
export async function recordJiraIssueForProblem(input: { actor: ForgeActor; opportunityId: string; issue: JiraIssue; siteUrl: string }) {
  const { actor } = input;
  const db = getDatabase();
  const synced = await syncJiraIssues([input.issue], actor, input.siteUrl);
  if (synced.saved === 0) throw new Error(synced.failed[0]?.reason ?? "The Jira issue could not be saved to Happy Morse.");
  const [item] = await db.select({ id: schema.productContextItems.id }).from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, actor.organizationId), eq(schema.productContextItems.source, provider), eq(schema.productContextItems.externalId, input.issue.id),
  )).limit(1);
  if (!item) throw new Error("The Jira issue could not be saved to Happy Morse.");
  await linkWorkToOpportunity({ organizationId: actor.organizationId, opportunityId: input.opportunityId, contextItemId: item.id });
  await db.insert(schema.externalPublications).values({
    organizationId: actor.organizationId, provider, entityType: "opportunity", entityId: input.opportunityId, itemKey: "parent",
    status: "created", title: input.issue.summary, externalId: input.issue.id, externalKey: input.issue.key,
    url: input.siteUrl ? issueUrl(input.siteUrl, input.issue.key) : null, contextItemId: item.id, createdByUserId: actor.userId,
  }).onConflictDoNothing();
  return { contextItemId: item.id, indexItemIds: synced.indexItemIds };
}

/** The Jira issue already created for a problem, so the app never creates a second one. */
export async function existingJiraIssueForProblem(organizationId: string, opportunityId: string) {
  const [row] = await getDatabase().select().from(schema.externalPublications).where(and(
    eq(schema.externalPublications.organizationId, organizationId), eq(schema.externalPublications.provider, provider),
    eq(schema.externalPublications.entityType, "opportunity"), eq(schema.externalPublications.entityId, opportunityId),
    eq(schema.externalPublications.status, "created"),
  )).limit(1);
  return row ? { issueId: row.externalId, key: row.externalKey, url: row.url } : null;
}

/** Demo backlog items that do not have a Jira issue yet, for the Forge app to create in the chosen project. */
export async function demoBacklogWithoutIssues(organizationId: string) {
  return getDatabase().select({
    id: schema.productContextItems.id, type: schema.productContextItems.type, title: schema.productContextItems.title,
    description: schema.productContextItems.description, status: schema.productContextItems.status,
  }).from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, organizationId),
    notInArray(schema.productContextItems.type, ["product_area", "product_strategy"]),
    or(isNull(schema.productContextItems.source), sql`${schema.productContextItems.source} <> ${provider}`),
  )).orderBy(schema.productContextItems.title);
}

/** Points demo backlog items at the Jira issues created for them, keeping their embeddings and matches. */
export async function attachBacklogToJira(organizationId: string, links: Array<{ itemId: string; issue: JiraIssue }>, siteUrl: string) {
  const db = getDatabase();
  let attached = 0;
  for (const link of links) {
    const result = await db.update(schema.productContextItems).set({
      source: provider, externalId: link.issue.id, url: siteUrl ? issueUrl(siteUrl, link.issue.key) : null,
      metadata: sql`${schema.productContextItems.metadata} || ${JSON.stringify(jiraMetadata(link.issue))}::jsonb`, updatedAt: new Date(),
    }).where(and(eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.id, link.itemId)));
    attached += result.rowCount ?? 0;
  }
  return attached;
}

/** The Jira app posted customer evidence as a comment on a Jira issue; remember what was shared. */
export async function recordJiraEvidencePushed(input: { organizationId: string; userId: string; contextItemId: string; commentId?: string | null }) {
  const db = getDatabase();
  const [item] = await db.select({ id: schema.productContextItems.id, url: schema.productContextItems.url }).from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, input.organizationId),
    eq(schema.productContextItems.id, input.contextItemId),
    eq(schema.productContextItems.source, provider),
  )).limit(1);
  if (!item) throw new Error("This Jira issue is not in Happy Morse");
  const demand = await evidenceDemand({ organizationId: input.organizationId, contextItemId: item.id });
  if (demand.feedbackCount === 0) throw new Error("No customer evidence is linked to this issue yet");
  const pushed = {
    commentId: input.commentId ?? null, pushedAt: new Date().toISOString(), pushedByUserId: input.userId,
    feedbackCount: demand.feedbackCount, accountCount: demand.accountCount, totalArr: demand.totalArr,
  };
  await db.update(schema.productContextItems).set({
    metadata: sql`${schema.productContextItems.metadata} || ${JSON.stringify({ happymorseEvidence: pushed })}::jsonb`,
    updatedAt: new Date(),
  }).where(and(eq(schema.productContextItems.organizationId, input.organizationId), eq(schema.productContextItems.id, item.id)));
  return { ...pushed, url: item.url };
}

export { jiraFeedbackCompany, jiraFeedbackDetails, jiraFeedbackRows, jiraFeedbackSchema, type JiraFeedback } from "./jira-feedback";

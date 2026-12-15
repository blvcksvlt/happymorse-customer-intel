import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { beginIntegrationWebhook, completeIntegrationWebhook } from "./webhooks";
import { getJiraOauthEnv } from "@happymorse/config";
import { getDatabase, schema } from "@happymorse/database";
import type { DeliveryPlan } from "@happymorse/product-intelligence/contracts";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { adfToText, markdownToAdf } from "./markdown";
import {
  IntegrationRequestError,
  claimOauthState,
  connectionSummary,
  createOauthState,
  getConnection,
  markReauthorizationRequired,
  requireConnection,
  requiresReauthorization,
  saveConnection,
  storedToken,
  updateConnection,
  updateTokens,
  type Connection,
} from "./oauth";
import { claimPublication, completePublication, failPublication, jiraStateType, linkWorkToOpportunity, recordExternalIssueState } from "./publications";

// Jira Cloud works like Linear: issues flow in as existing work (so customer reports are filed under
// work the team already tracks), and approved problems or documents can be sent back as an epic with
// child tickets. Uses Atlassian OAuth 2.0 (3LO); every customer site authorizes Happy Morse's app.

const provider = "jira" as const;
// manage:jira-webhook lets Happy Morse register webhooks so changes arrive immediately instead of hourly.
// No user-profile scope: Happy Morse never reads or stores Atlassian account data (see Personal Data Reporting API).
const scopes = ["read:jira-work", "write:jira-work", "manage:jira-webhook", "offline_access"];
const webhookEvents = ["jira:issue_created", "jira:issue_updated", "jira:issue_deleted"];
// Jira expires dynamic webhooks after 30 days; they are refreshed well before that.
const webhookRefreshAfterMs = 20 * 86_400_000;
const maxIssuesPerSync = 1_000;

type JiraMetadata = {
  siteUrl?: string;
  sites?: Array<{ id: string; name: string; url: string }>;
  projects?: Array<{ id: string; key: string; name: string }>;
  syncProjectKeys?: string[];
  syncedThrough?: string;
  webhook?: { ids: number[]; secretHash: string; registeredAt: string; refreshedAt: string; jqlFilter: string } | null;
  webhookError?: string | null;
};

const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number().optional(), scope: z.string().optional() });

async function tokenRequest(body: Record<string, string>) {
  const response = await fetch("https://auth.atlassian.com/oauth/token", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), cache: "no-store",
  });
  if (!response.ok) throw new IntegrationRequestError(provider, response.status, "Atlassian did not accept the token request");
  return tokenSchema.parse(await response.json());
}

export async function createJiraAuthorization(input: { organizationId: string; userId: string }) {
  const env = getJiraOauthEnv();
  const state = await createOauthState({ provider, ...input });
  const url = new URL("https://auth.atlassian.com/authorize");
  url.searchParams.set("audience", "api.atlassian.com");
  url.searchParams.set("client_id", env.JIRA_CLIENT_ID);
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("redirect_uri", env.JIRA_REDIRECT_URI);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

export async function completeJiraAuthorization(input: { code: string; state: string; organizationId: string; userId: string }) {
  await claimOauthState({ provider, ...input });
  const env = getJiraOauthEnv();
  const tokens = await tokenRequest({ grant_type: "authorization_code", client_id: env.JIRA_CLIENT_ID, client_secret: env.JIRA_CLIENT_SECRET, code: input.code, redirect_uri: env.JIRA_REDIRECT_URI });
  const resourcesResponse = await fetch("https://api.atlassian.com/oauth/token/accessible-resources", { headers: { authorization: `Bearer ${tokens.access_token}`, accept: "application/json" }, cache: "no-store" });
  if (!resourcesResponse.ok) throw new Error("Atlassian did not return the connected Jira sites");
  const sites = z.array(z.object({ id: z.string(), name: z.string(), url: z.string(), scopes: z.array(z.string()).optional() })).parse(await resourcesResponse.json())
    .filter((site) => !site.scopes || site.scopes.some((scope) => scope.includes("jira")));
  const site = sites[0];
  if (!site) throw new Error("No Jira site was authorized");
  const connection = await saveConnection({
    provider, organizationId: input.organizationId, userId: input.userId, workspaceId: site.id, workspaceName: site.name,
    accessToken: tokens.access_token, refreshToken: tokens.refresh_token, expiresIn: tokens.expires_in, scopes: tokens.scope?.split(" ") ?? scopes,
    metadata: { siteUrl: site.url, sites: sites.map(({ id, name, url }) => ({ id, name, url })) } satisfies JiraMetadata,
  });
  return { connectionId: connection.id, workspaceName: site.name };
}

async function accessToken(connection: Connection) {
  if (!connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() > Date.now() + 60_000) return storedToken(connection, "access");
  const env = getJiraOauthEnv();
  // Atlassian rotates refresh tokens, so the new one must be stored every time.
  const tokens = await tokenRequest({ grant_type: "refresh_token", client_id: env.JIRA_CLIENT_ID, client_secret: env.JIRA_CLIENT_SECRET, refresh_token: storedToken(connection, "refresh") });
  await updateTokens(connection, { accessToken: tokens.access_token, refreshToken: tokens.refresh_token, expiresIn: tokens.expires_in });
  return tokens.access_token;
}

async function jira<T>(connection: Connection, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await accessToken(connection);
  const response = await fetch(`https://api.atlassian.com/ex/jira/${connection.externalWorkspaceId}/rest/api/3${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = "";
    try {
      const payload = JSON.parse(text) as { errorMessages?: string[]; errors?: Record<string, string> };
      detail = [...(payload.errorMessages ?? []), ...Object.entries(payload.errors ?? {}).map(([field, message]) => `${field}: ${message}`)].join("; ");
    } catch { /* Non-JSON error bodies carry no useful detail. */ }
    // 403 usually means no permission in one project, not a revoked connection.
    if (response.status === 401) await markReauthorizationRequired(connection, "Jira access was revoked. Reconnect Jira.");
    throw new IntegrationRequestError(provider, response.status, detail ? `Jira: ${detail}` : `Jira request failed (${response.status})`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export async function getJiraConnectionSummary(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  const metadata = (connection?.metadata ?? {}) as JiraMetadata;
  return {
    ...connectionSummary(connection), siteUrl: metadata.siteUrl ?? null, projects: metadata.projects ?? [], syncProjectKeys: metadata.syncProjectKeys ?? [],
    liveUpdates: Boolean(metadata.webhook?.ids.length), liveUpdatesError: metadata.webhookError ?? null,
  };
}

export async function getJiraDestinations(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  if (!connection || connection.status !== "connected") return { connected: false as const, projects: [] };
  const result = await jira<{ values: Array<{ id: string; key: string; name: string }> }>(connection, "/project/search?maxResults=100&orderBy=name");
  const projects = result.values.map(({ id, key, name }) => ({ id, key, name }));
  await updateConnection(connection.id, { metadata: { ...connection.metadata, projects } });
  return { connected: true as const, projects };
}

export async function configureJira(organizationId: string, input: { syncProjectKeys: string[] }) {
  const connection = await requireConnection(organizationId, provider, "Jira");
  await updateConnection(connection.id, { metadata: { ...connection.metadata, syncProjectKeys: input.syncProjectKeys, syncedThrough: undefined } });
  // The webhook filter lists projects, so it is re-registered when the selection changes.
  const webhooks = await registerJiraWebhooks(organizationId);
  return { saved: true, liveUpdates: webhooks.registered, liveUpdatesError: webhooks.registered ? null : webhooks.reason };
}

// ---------- Webhooks: changes arrive as they happen ----------

const hashSecret = (value: string) => createHash("sha256").update(value).digest("hex");

function webhookBaseUrl() {
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  // Jira only delivers to public HTTPS endpoints; local development keeps the hourly sync.
  return base?.startsWith("https://") ? base : null;
}

// Registers (or re-registers) one webhook per connection for issue changes in the synced projects.
export async function registerJiraWebhooks(organizationId: string): Promise<{ registered: true } | { registered: false; reason: string }> {
  const connection = await requireConnection(organizationId, provider, "Jira");
  const metadata = connection.metadata as JiraMetadata;
  const base = webhookBaseUrl();
  const fail = async (reason: string) => {
    await updateConnection(connection.id, { metadata: { ...connection.metadata, webhook: null, webhookError: reason } });
    return { registered: false as const, reason };
  };
  if (!base) return fail("Live updates need a public HTTPS address (NEXT_PUBLIC_APP_URL). Syncing hourly instead.");
  try {
    if (metadata.webhook?.ids.length) {
      await jira(connection, "/webhook", { method: "DELETE", body: { webhookIds: metadata.webhook.ids } }).catch(() => undefined);
    }
    const projectKeys = metadata.syncProjectKeys?.length ? metadata.syncProjectKeys : (metadata.projects ?? (await getJiraDestinations(organizationId)).projects).map((project) => project.key);
    if (projectKeys.length === 0) return fail("No Jira projects to watch yet.");
    const jqlFilter = `project IN (${projectKeys.slice(0, 100).map((key) => `"${key.replace(/"/g, "")}"`).join(", ")})`;
    const secret = randomBytes(24).toString("base64url");
    const url = `${base}/api/integrations/jira/webhook?connection=${connection.id}&secret=${secret}`;
    const result = await jira<{ webhookRegistrationResult?: Array<{ createdWebhookId?: number; errors?: string[] }> }>(connection, "/webhook", {
      method: "POST", body: { url, webhooks: [{ events: webhookEvents, jqlFilter }] },
    });
    const ids = (result.webhookRegistrationResult ?? []).map((item) => item.createdWebhookId).filter((id): id is number => typeof id === "number");
    if (ids.length === 0) return fail(`Jira did not register the webhook${result.webhookRegistrationResult?.[0]?.errors?.length ? `: ${result.webhookRegistrationResult[0].errors.join("; ")}` : ""}. Syncing hourly instead.`);
    const now = new Date().toISOString();
    await updateConnection(connection.id, { metadata: { ...connection.metadata, webhook: { ids, secretHash: hashSecret(secret), registeredAt: now, refreshedAt: now, jqlFilter }, webhookError: null } });
    return { registered: true };
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : "Jira webhooks could not be registered"}. Syncing hourly instead.`);
  }
}

export async function refreshJiraWebhooksIfDue(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  const webhook = (connection?.metadata as JiraMetadata | undefined)?.webhook;
  if (!connection || connection.status !== "connected" || !webhook?.ids.length) return { refreshed: false };
  if (Date.now() - new Date(webhook.refreshedAt).getTime() < webhookRefreshAfterMs) return { refreshed: false };
  try {
    await jira(connection, "/webhook/refresh", { method: "PUT", body: { webhookIds: webhook.ids } });
    await updateConnection(connection.id, { metadata: { ...connection.metadata, webhook: { ...webhook, refreshedAt: new Date().toISOString() } } });
    return { refreshed: true };
  } catch {
    // Expired or deleted on Jira's side: register afresh.
    return { refreshed: (await registerJiraWebhooks(organizationId)).registered };
  }
}

export async function jiraSyncIsDue(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  if (!connection || connection.status !== "connected") return false;
  const live = Boolean((connection.metadata as JiraMetadata).webhook?.ids.length);
  const last = connection.lastSyncAt?.getTime() ?? 0;
  // With live updates a daily reconciliation is enough; without them, sync hourly.
  return Date.now() - last > (live ? 24 * 3_600_000 : 55 * 60_000);
}

const webhookPayloadSchema = z.object({
  webhookEvent: z.string(),
  issue: z.object({ id: z.string(), key: z.string().optional(), fields: z.object({ status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }).optional() }).nullable().optional() }).passthrough().optional() }).passthrough().optional(),
});

// Verifies the per-connection secret in the webhook URL, applies deletions and status changes immediately,
// and asks for an incremental sync to pick up everything else.
export async function handleJiraWebhook(input: { connectionId: string; secret: string; payload: unknown; deliveryId: string }) {
  const db = getDatabase();
  const [connection] = await db.select().from(schema.integrationConnections).where(and(eq(schema.integrationConnections.id, input.connectionId), eq(schema.integrationConnections.provider, provider))).limit(1);
  const expected = (connection?.metadata as JiraMetadata | undefined)?.webhook?.secretHash;
  if (!connection || !expected) return { accepted: false as const };
  const supplied = Buffer.from(hashSecret(input.secret));
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, Buffer.from(expected))) return { accepted: false as const };
  const parsed = webhookPayloadSchema.safeParse(input.payload);
  if (!parsed.success || !parsed.data.issue) return { accepted: true as const, organizationId: connection.organizationId, syncRequested: false };
  const delivery = await beginIntegrationWebhook({ provider, deliveryId: input.deliveryId, eventType: parsed.data.webhookEvent, externalWorkspaceId: connection.externalWorkspaceId });
  if (delivery.duplicate) return { accepted: true as const, duplicate: true as const, organizationId: connection.organizationId, syncRequested: false };
  const issue = parsed.data.issue;
  if (parsed.data.webhookEvent === "jira:issue_deleted") {
    await recordExternalIssueState({ organizationId: connection.organizationId, provider, externalId: issue.id, name: "Deleted", type: "deleted" });
    await db.update(schema.productContextItems).set({
      status: "Deleted", metadata: sql`${schema.productContextItems.metadata} || ${JSON.stringify({ state: { name: "Deleted", type: "deleted" } })}::jsonb`, updatedAt: new Date(),
    }).where(and(eq(schema.productContextItems.organizationId, connection.organizationId), eq(schema.productContextItems.source, provider), eq(schema.productContextItems.externalId, issue.id)));
    await completeIntegrationWebhook(delivery.eventId);
    return { accepted: true as const, duplicate: false as const, organizationId: connection.organizationId, syncRequested: false };
  }
  const status = issue.fields?.status;
  if (status) await recordExternalIssueState({ organizationId: connection.organizationId, provider, externalId: issue.id, name: status.name, type: jiraStateType(status.name, status.statusCategory?.key) });
  return { accepted: true as const, duplicate: false as const, organizationId: connection.organizationId, syncRequested: true, eventId: delivery.eventId };
}

// ---------- Sync: Jira issues become existing work ----------

const jiraIssueSchema = z.object({
  id: z.string(),
  key: z.string(),
  fields: z.object({
    summary: z.string().nullable().optional(),
    description: z.unknown().optional(),
    status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }).optional() }).nullable().optional(),
    issuetype: z.object({ name: z.string(), subtask: z.boolean().optional() }).nullable().optional(),
    priority: z.object({ name: z.string() }).nullable().optional(),
    duedate: z.string().nullable().optional(),
    project: z.object({ key: z.string(), name: z.string() }).nullable().optional(),
    labels: z.array(z.string()).optional(),
    created: z.string().optional(),
    updated: z.string().optional(),
    fixVersions: z.array(z.object({ name: z.string(), releaseDate: z.string().nullable().optional() })).optional(),
    // Jira Cloud's default sprint field; absent on sites that don't use Jira Software sprints.
    customfield_10020: z.array(z.object({ id: z.number().optional(), name: z.string(), state: z.string().optional(), startDate: z.string().nullable().optional(), endDate: z.string().nullable().optional() })).nullable().optional(),
  }),
});

const priorityNumber = (name: string | undefined) => {
  const value = (name ?? "").toLowerCase();
  if (["highest", "blocker", "critical", "urgent"].includes(value)) return 1;
  if (value === "high" || value === "major") return 2;
  if (value === "medium" || value === "normal") return 3;
  if (["low", "lowest", "minor", "trivial"].includes(value)) return 4;
  return 0;
};

function normalizeJiraIssue(issue: z.infer<typeof jiraIssueSchema>, siteUrl: string, areaId: string) {
  const fields = issue.fields;
  const category = fields.status?.statusCategory?.key ?? "indeterminate";
  const stateType = jiraStateType(fields.status?.name ?? "", category);
  const isBug = /bug|defect|incident/i.test(fields.issuetype?.name ?? "");
  const sprint = (fields.customfield_10020 ?? []).filter((item) => item.startDate && item.endDate).at(-1);
  const release = (fields.fixVersions ?? [])[0];
  return {
    source: provider,
    externalId: issue.id,
    type: isBug ? "known_bug" : category === "new" ? "backlog_item" : "existing_work",
    title: (fields.summary ?? issue.key).replace(/\s+/g, " ").trim(),
    description: adfToText(fields.description).trim() || fields.summary || issue.key,
    status: fields.status?.name ?? "Unknown",
    productAreaId: areaId,
    url: `${siteUrl.replace(/\/$/, "")}/browse/${issue.key}`,
    sourceCreatedAt: fields.created ? new Date(fields.created) : null,
    sourceUpdatedAt: fields.updated ? new Date(fields.updated) : null,
    metadata: {
      sourceType: "jira_issue",
      identifier: issue.key,
      state: { name: fields.status?.name ?? "Unknown", type: stateType },
      issueType: fields.issuetype?.name ?? null,
      labels: fields.labels ?? [],
      priority: priorityNumber(fields.priority?.name),
      priorityLabel: fields.priority?.name ?? null,
      estimate: null,
      dueDate: fields.duedate ?? null,
      cycle: sprint ? { number: sprint.id ?? 0, name: sprint.name, startsAt: sprint.startDate!, endsAt: sprint.endDate! } : null,
      project: release ? { name: release.name, targetDate: release.releaseDate ?? null } : null,
    },
  };
}

// Pulls issues changed since the last sync (the first sync covers the last 180 days) and upserts them as
// existing work. Returns the items whose text changed so the caller can make them searchable.
export async function syncJiraConnection(organizationId: string) {
  const connection = await requireConnection(organizationId, provider, "Jira");
  const metadata = connection.metadata as JiraMetadata;
  const siteUrl = metadata.siteUrl ?? "";
  const startedAt = new Date();
  await updateConnection(connection.id, { lastSyncStatus: "syncing", lastSyncError: null });
  try {
    const since = metadata.syncedThrough ? Math.ceil((Date.now() - new Date(metadata.syncedThrough).getTime()) / 60_000) + 10 : null;
    const clauses = [
      metadata.syncProjectKeys?.length ? `project in (${metadata.syncProjectKeys.map((key) => `"${key.replace(/"/g, "")}"`).join(",")})` : null,
      since ? `updated >= "-${since}m"` : "updated >= -180d",
    ].filter(Boolean);
    const jql = `${clauses.join(" AND ")} ORDER BY updated ASC`;
    const db = getDatabase();
    const changedItemIds: string[] = [];
    let nextPageToken: string | undefined;
    let seen = 0;
    do {
      const page = await jira<{ issues: unknown[]; nextPageToken?: string; isLast?: boolean }>(connection, "/search/jql", {
        method: "POST",
        body: { jql, maxResults: 100, nextPageToken, fields: ["summary", "description", "status", "issuetype", "priority", "duedate", "project", "labels", "created", "updated", "fixVersions", "customfield_10020"] },
      });
      for (const raw of page.issues) {
        const parsed = jiraIssueSchema.safeParse(raw);
        if (!parsed.success) continue;
        // Sub-tasks aren't existing work, but tickets Happy Morse created may be sub-tasks, so track their status.
        await recordExternalIssueState({ organizationId, provider, externalId: parsed.data.id, name: parsed.data.fields.status?.name ?? "Unknown", type: jiraStateType(parsed.data.fields.status?.name ?? "", parsed.data.fields.status?.statusCategory?.key) });
        if (parsed.data.fields.issuetype?.subtask) continue;
        seen += 1;
        const issue = parsed.data;
        const [area] = await db.insert(schema.productAreas).values({
          organizationId, name: issue.fields.project?.name ?? "Jira", description: `Jira project ${issue.fields.project?.key ?? ""}`.trim(), createdByUserId: connection.connectedByUserId,
        }).onConflictDoUpdate({ target: [schema.productAreas.organizationId, schema.productAreas.name], set: { updatedAt: new Date() } }).returning({ id: schema.productAreas.id });
        const canonical = normalizeJiraIssue(issue, siteUrl, area!.id);
        const [previous] = await db.select({ title: schema.productContextItems.title, description: schema.productContextItems.description, status: schema.productContextItems.status, type: schema.productContextItems.type })
          .from(schema.productContextItems).where(and(eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.source, provider), eq(schema.productContextItems.externalId, issue.id))).limit(1);
        const textChanged = !previous || previous.title !== canonical.title || previous.description !== canonical.description || previous.status !== canonical.status || previous.type !== canonical.type;
        const [item] = await db.insert(schema.productContextItems).values({
          organizationId, createdByUserId: connection.connectedByUserId, ...canonical, processingStatus: "pending",
        }).onConflictDoUpdate({
          target: [schema.productContextItems.organizationId, schema.productContextItems.source, schema.productContextItems.externalId],
          set: { ...canonical, ...(textChanged ? { processingStatus: "pending", processingError: null } : {}), updatedAt: new Date() },
        }).returning({ id: schema.productContextItems.id });
        if (textChanged) changedItemIds.push(item!.id);
      }
      nextPageToken = page.isLast === false || page.nextPageToken ? page.nextPageToken : undefined;
    } while (nextPageToken && seen < maxIssuesPerSync);
    await updateConnection(connection.id, {
      lastSyncStatus: "completed", lastSyncError: null, lastSyncAt: new Date(),
      // Only advance the cursor when the whole window was read.
      metadata: { ...connection.metadata, ...(nextPageToken ? {} : { syncedThrough: startedAt.toISOString() }), lastSyncCount: seen },
    });
    return { itemsFound: seen, changedItemIds, more: Boolean(nextPageToken) };
  } catch (error) {
    await updateConnection(connection.id, {
      lastSyncStatus: "failed",
      lastSyncError: requiresReauthorization(error) && (error as IntegrationRequestError).status === 401 ? "Jira access was revoked. Reconnect Jira." : error instanceof Error ? error.message.slice(0, 500) : "Jira sync failed. Try Sync now.",
    });
    throw error;
  }
}

// ---------- Publish: approved work becomes an epic with child tickets ----------

type IssueType = { id: string; name: string; subtask: boolean; hierarchyLevel: number };
const jiraPriorityName: Record<DeliveryPlan["priority"], string> = { urgent: "Highest", high: "High", medium: "Medium", low: "Low" };

async function projectIssueTypes(connection: Connection, projectKey: string): Promise<IssueType[]> {
  const result = await jira<{ issueTypes?: Array<Record<string, unknown>>; values?: Array<Record<string, unknown>> }>(connection, `/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=50`);
  return (result.issueTypes ?? result.values ?? []).map((type) => ({
    id: String(type.id), name: String(type.name), subtask: Boolean(type.subtask), hierarchyLevel: Number(type.hierarchyLevel ?? (type.subtask ? -1 : 0)),
  }));
}

function chooseTypes(types: IssueType[]) {
  const standard = types.filter((type) => !type.subtask && type.hierarchyLevel === 0);
  const named = (pattern: RegExp) => standard.find((type) => pattern.test(type.name));
  const epic = types.find((type) => type.hierarchyLevel === 1) ?? types.find((type) => /epic/i.test(type.name));
  const parent = epic ?? named(/story/i) ?? named(/task/i) ?? standard[0];
  const subtask = types.find((type) => type.subtask);
  const child = (kind: "story" | "task" | "bug") => {
    if (!epic) return subtask ?? null;
    return (kind === "bug" ? named(/bug/i) : kind === "story" ? named(/story/i) : named(/task/i)) ?? named(/story|task/i) ?? standard[0] ?? null;
  };
  return { parent, child };
}

async function createJiraIssue(connection: Connection, fields: Record<string, unknown>) {
  try {
    return await jira<{ id: string; key: string }>(connection, "/issue", { method: "POST", body: { fields } });
  } catch (error) {
    // Projects that hide priority on the create screen reject it; the ticket matters more than its priority.
    if (error instanceof IntegrationRequestError && error.status === 400 && /priority/i.test(error.message) && "priority" in fields) {
      const { priority: _priority, ...rest } = fields;
      return jira<{ id: string; key: string }>(connection, "/issue", { method: "POST", body: { fields: rest } });
    }
    throw error;
  }
}

export async function publishPlanToJira(input: { organizationId: string; userId: string; plan: Pick<DeliveryPlan, "entityType" | "entityId" | "opportunityId" | "priority" | "parent" | "children">; projectKey: string }) {
  const connection = await requireConnection(input.organizationId, provider, "Jira");
  const siteUrl = ((connection.metadata as JiraMetadata).siteUrl ?? "").replace(/\/$/, "");
  const types = await projectIssueTypes(connection, input.projectKey);
  const chosen = chooseTypes(types);
  if (!chosen.parent) throw new Error("This Jira project has no issue types Happy Morse can create");
  const target = { organizationId: input.organizationId, provider, entityType: input.plan.entityType, entityId: input.plan.entityId };
  const results: Array<{ itemKey: string; title: string; key: string | null; url: string | null; created: boolean }> = [];
  const contextItemIds: string[] = [];
  const db = getDatabase();

  const parentClaim = await claimPublication({ ...target, itemKey: "parent", title: input.plan.parent.title, userId: input.userId });
  let parentKey: string;
  if (parentClaim.state === "existing") {
    parentKey = parentClaim.externalKey ?? parentClaim.externalId;
    results.push({ itemKey: "parent", title: input.plan.parent.title, key: parentClaim.externalKey, url: parentClaim.url, created: false });
  } else {
    try {
      const created = await createJiraIssue(connection, {
        project: { key: input.projectKey }, issuetype: { id: chosen.parent.id }, summary: input.plan.parent.title.slice(0, 250),
        description: markdownToAdf(input.plan.parent.description), priority: { name: jiraPriorityName[input.plan.priority] },
      });
      const issue = jiraIssueSchema.parse(await jira(connection, `/issue/${created.key}?fields=summary,description,status,issuetype,priority,duedate,project,labels,created,updated,fixVersions`));
      const [area] = await db.insert(schema.productAreas).values({
        organizationId: input.organizationId, name: issue.fields.project?.name ?? "Jira", description: `Jira project ${input.projectKey}`, createdByUserId: input.userId,
      }).onConflictDoUpdate({ target: [schema.productAreas.organizationId, schema.productAreas.name], set: { updatedAt: new Date() } }).returning({ id: schema.productAreas.id });
      const canonical = normalizeJiraIssue(issue, siteUrl, area!.id);
      const [item] = await db.insert(schema.productContextItems).values({ organizationId: input.organizationId, createdByUserId: input.userId, ...canonical, processingStatus: "pending" })
        .onConflictDoUpdate({ target: [schema.productContextItems.organizationId, schema.productContextItems.source, schema.productContextItems.externalId], set: { ...canonical, processingStatus: "pending", updatedAt: new Date() } })
        .returning({ id: schema.productContextItems.id });
      await linkWorkToOpportunity({ organizationId: input.organizationId, opportunityId: input.plan.opportunityId, contextItemId: item!.id });
      const url = `${siteUrl}/browse/${created.key}`;
      await completePublication(parentClaim.id, { externalId: created.id, externalKey: created.key, url, contextItemId: item!.id, metadata: { issueType: chosen.parent.name, state: canonical.metadata.state } });
      contextItemIds.push(item!.id);
      parentKey = created.key;
      results.push({ itemKey: "parent", title: input.plan.parent.title, key: created.key, url, created: true });
    } catch (error) {
      await failPublication(parentClaim.id, error);
      throw error;
    }
  }

  for (const child of input.plan.children) {
    const itemKey = `child:${child.key}`;
    const claim = await claimPublication({ ...target, itemKey, title: child.title, userId: input.userId });
    if (claim.state === "existing") { results.push({ itemKey, title: child.title, key: claim.externalKey, url: claim.url, created: false }); continue; }
    const type = chosen.child(child.kind);
    try {
      if (!type) throw new Error("This Jira project has no issue type for child tickets");
      const created = await createJiraIssue(connection, {
        project: { key: input.projectKey }, issuetype: { id: type.id }, summary: child.title.slice(0, 250),
        description: markdownToAdf(child.description), parent: { key: parentKey }, priority: { name: jiraPriorityName[input.plan.priority] },
      });
      const url = `${siteUrl}/browse/${created.key}`;
      await completePublication(claim.id, { externalId: created.id, externalKey: created.key, url, parentExternalId: parentKey, metadata: { issueType: type.name, state: { name: "To Do", type: "unstarted" } } });
      results.push({ itemKey, title: child.title, key: created.key, url, created: true });
    } catch (error) {
      await failPublication(claim.id, error);
      results.push({ itemKey, title: child.title, key: null, url: null, created: false });
    }
  }
  return { provider, results, contextItemIds, failed: results.filter((item) => !item.url).length };
}

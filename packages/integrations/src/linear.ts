import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getLinearOauthEnv, getLinearWebhookEnv } from "@happymorse/config";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq, gt, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DeliveryPlan } from "@happymorse/product-intelligence/contracts";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./crypto";
import { claimPublication, completePublication, failPublication, linearStateType, linkWorkToOpportunity, recordExternalIssueState } from "./publications";

const provider = "linear" as const;
const authorizeEndpoint = "https://linear.app/oauth/authorize";
const tokenEndpoint = "https://api.linear.app/oauth/token";
const revokeEndpoint = "https://api.linear.app/oauth/revoke";
const graphqlEndpoint = "https://api.linear.app/graphql";

async function markLinearItemSemanticPending(organizationId: string, itemId: string, areaId: string) {
  const now = new Date();
  try {
    await getDatabase().insert(schema.graphProjectionStates).values({
      organizationId,
      entityType: "product_context",
      entityId: itemId,
      status: "pending",
      attemptCount: 0,
      lastError: null,
      indexedAt: null,
    }).onConflictDoUpdate({
      target: [schema.graphProjectionStates.organizationId, schema.graphProjectionStates.entityType, schema.graphProjectionStates.entityId],
      set: { status: "pending", contentHash: null, lastError: null, lastFailedAt: null, indexedAt: null, updatedAt: now },
    });
    await getDatabase().insert(schema.graphProjectionStates).values({
      organizationId,
      entityType: "product_area",
      entityId: areaId,
      status: "pending",
      attemptCount: 0,
    }).onConflictDoNothing();
  } catch {
    // Linear work is canonical in PostgreSQL even when semantic status metadata is temporarily unavailable.
  }
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive().optional(),
  scope: z.union([z.string(), z.array(z.string())]).optional().default(""),
  token_type: z.string().optional(),
});

const workspaceSchema = z.object({
  organization: z.object({ id: z.string(), name: z.string() }),
  teams: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string(), key: z.string() })) }),
});

const issueSchema = z.object({
  id: z.string(), identifier: z.string(), title: z.string(), description: z.string().nullable().optional(), url: z.string(),
  createdAt: z.string(), updatedAt: z.string(),
  state: z.object({ id: z.string(), name: z.string(), type: z.string() }),
  team: z.object({ id: z.string(), name: z.string(), key: z.string() }),
  project: z.object({ id: z.string(), name: z.string(), targetDate: z.string().nullable().optional() }).nullable().optional(),
  assignee: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  labels: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string() })) }),
  priority: z.number().nullable().optional(),
  priorityLabel: z.string().nullable().optional(),
  estimate: z.number().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  cycle: z.object({ id: z.string(), number: z.number(), name: z.string().nullable().optional(), startsAt: z.string(), endsAt: z.string() }).nullable().optional(),
});

// Bump when the synced issue fields change, so the next sync re-imports every issue once.
const issueFieldsVersion = 2;
const planningFields = "priority priorityLabel estimate dueDate cycle { id number name startsAt endsAt }";

type Connection = typeof schema.integrationConnections.$inferSelect;

export type LinearSyncResult = {
  runId: string;
  itemsFound: number; itemsImported: number; itemsUpdated: number; itemsUnchanged: number;
  itemsIndexed: number; indexingFailures: number;
  failedItems: Array<{ itemId: string; reason: string }>;
  itemsCreated: number;
  canonicalFailures: number;
  canonicalFailedItems: Array<{ externalId: string; reason: string }>;
  indexingPending: number;
  indexingSucceeded: number;
  indexingFailed: number;
  canonicalStatus: "idle" | "syncing" | "completed" | "completed_with_warnings" | "failed";
  semanticStatus: "pending" | "indexed" | "failed";
  startedAt: string;
  canonicalCompletedAt: string | null;
  completedAt: string | null;
  errorSummary: string | null;
  outcome: "SUCCESS" | "SUCCESS_WITH_WARNINGS" | "FAILED" | null;
  syncMode?: "full" | "incremental";
};

function emptySyncResult(runId: string): LinearSyncResult {
  return {
    runId,
    itemsFound: 0,
    itemsImported: 0,
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsUnchanged: 0,
    canonicalFailures: 0,
    canonicalFailedItems: [],
    itemsIndexed: 0,
    indexingFailures: 0,
    indexingPending: 0,
    indexingSucceeded: 0,
    indexingFailed: 0,
    failedItems: [],
    canonicalStatus: "idle",
    semanticStatus: "pending",
    startedAt: new Date().toISOString(),
    canonicalCompletedAt: null,
    completedAt: null,
    errorSummary: null,
    outcome: null,
  };
}

function currentSync(connectionId: string, organizationId: string, runId: string) {
  return and(eq(schema.integrationConnections.id, connectionId), eq(schema.integrationConnections.organizationId, organizationId),
    eq(schema.integrationConnections.status, "connected"), sql`${schema.integrationConnections.metadata}->>'syncRunId' = ${runId}`);
}

export async function beginLinearSync(connectionId: string, organizationId: string, runId: string) {
  await getDatabase().transaction(async (tx) => {
    const [connection] = await tx.update(schema.integrationConnections).set({
      lastSyncStatus: "pending", lastSyncError: null,
      metadata: sql`${schema.integrationConnections.metadata} || ${JSON.stringify({ syncRunId: runId })}::jsonb`, updatedAt: new Date(),
    }).where(and(eq(schema.integrationConnections.id, connectionId), eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.status, "connected"))).returning({ id: schema.integrationConnections.id });
    if (!connection) throw new Error("Linear is not connected");
    await tx.insert(schema.integrationSyncRuns).values({ id: runId, connectionId, organizationId, result: emptySyncResult(runId) });
  });
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// Deterministic IDs make issue creation safe to retry. Linear only accepts the UUID v4 layout, so the
// version bits are set to 4 even though the value is derived from a hash.
function stableUuid(value: string) {
  const bytes = Buffer.from(createHash("sha256").update(value).digest().subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function stableMetadata(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableMetadata).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableMetadata(item)}`).join(",")}}`;
  return JSON.stringify(value ?? null) ?? "null";
}

function tokenScopes(scope: string | string[]) {
  return Array.isArray(scope) ? scope : scope.split(/[\s,]+/).filter(Boolean);
}

function safeMessage(error: unknown, fallback: string) {
  return (error instanceof Error ? error.message : fallback).slice(0, 1_000);
}

class LinearRequestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "LinearRequestError";
  }
}

function requiresLinearReauthorization(error: unknown) {
  return (error instanceof LinearRequestError && [400, 401, 403].includes(error.status))
    || (error instanceof Error && /token is unavailable|reconnect linear/i.test(error.message));
}

async function parseResponse(response: Response, fallback: string) {
  const text = await response.text();
  let payload: unknown;
  try { payload = text ? JSON.parse(text) : {}; }
  catch { throw new LinearRequestError(response.status, fallback); }
  if (!response.ok) throw new LinearRequestError(response.status, fallback);
  return payload;
}

async function exchangeToken(body: URLSearchParams) {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    cache: "no-store",
  });
  return tokenSchema.parse(await parseResponse(response, "Linear did not accept the OAuth token request"));
}

async function graphql<T>(accessToken: string, query: string, variables: Record<string, unknown> = {}) {
  const response = await fetch(graphqlEndpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  const payload = await parseResponse(response, "Linear could not complete the requested operation") as { data?: T; errors?: Array<{ message?: string; extensions?: { userPresentableMessage?: string } }> };
  // Linear's user-presentable message says what was wrong ("Could not find referenced Team.") where the
  // top-level message is generic ("Argument Validation Error").
  if (payload.errors?.length || !payload.data) {
    const first = payload.errors?.[0];
    throw new Error(first?.extensions?.userPresentableMessage ? `Linear: ${first.extensions.userPresentableMessage}` : first?.message || "Linear returned an incomplete response");
  }
  return payload.data;
}

function accessTokenFields(token: string) {
  const encrypted = encryptIntegrationSecret(token);
  return { encryptedAccessToken: encrypted.encrypted, accessTokenIv: encrypted.iv, accessTokenTag: encrypted.tag };
}

function refreshTokenFields(token?: string) {
  if (!token) return {};
  const encrypted = encryptIntegrationSecret(token);
  return { encryptedRefreshToken: encrypted.encrypted, refreshTokenIv: encrypted.iv, refreshTokenTag: encrypted.tag };
}

function authorizationRefreshTokenFields(token?: string) {
  return token ? refreshTokenFields(token) : {
    encryptedRefreshToken: null,
    refreshTokenIv: null,
    refreshTokenTag: null,
  };
}

function storedSecret(connection: Connection, kind: "access" | "refresh") {
  const encrypted = kind === "access" ? connection.encryptedAccessToken : connection.encryptedRefreshToken;
  const iv = kind === "access" ? connection.accessTokenIv : connection.refreshTokenIv;
  const tag = kind === "access" ? connection.accessTokenTag : connection.refreshTokenTag;
  if (!encrypted || !iv || !tag) throw new Error(`The Linear ${kind} token is unavailable. Reconnect Linear.`);
  return decryptIntegrationSecret({ encrypted, iv, tag });
}

async function freshAccessToken(connection: Connection) {
  if (connection.status !== "connected") throw new Error("Reconnect Linear before continuing.");
  if (!connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() > Date.now() + 60_000) return storedSecret(connection, "access");
  const refreshToken = storedSecret(connection, "refresh");
  const env = getLinearOauthEnv();
  const tokens = await exchangeToken(new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: "refresh_token",
    client_id: env.LINEAR_CLIENT_ID,
    client_secret: env.LINEAR_CLIENT_SECRET,
  }));
  await getDatabase().update(schema.integrationConnections).set({
    ...accessTokenFields(tokens.access_token),
    ...refreshTokenFields(tokens.refresh_token),
    tokenExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1_000) : null,
    scopes: tokenScopes(tokens.scope),
    status: "connected",
    updatedAt: new Date(),
  }).where(and(eq(schema.integrationConnections.id, connection.id), eq(schema.integrationConnections.organizationId, connection.organizationId)));
  return tokens.access_token;
}

export async function createLinearAuthorization(input: { organizationId: string; userId: string }) {
  const env = getLinearOauthEnv();
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const encrypted = encryptIntegrationSecret(verifier);
  await getDatabase().insert(schema.integrationOauthStates).values({
    organizationId: input.organizationId,
    userId: input.userId,
    provider,
    stateHash: hash(state),
    encryptedCodeVerifier: encrypted.encrypted,
    verifierIv: encrypted.iv,
    verifierTag: encrypted.tag,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  const url = new URL(authorizeEndpoint);
  url.searchParams.set("client_id", env.LINEAR_CLIENT_ID);
  url.searchParams.set("redirect_uri", env.LINEAR_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  // comments:create lets a PM push an approved customer-evidence summary onto linked issues.
  url.searchParams.set("scope", "read,issues:create,comments:create");
  url.searchParams.set("actor", "app");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function completeLinearAuthorization(input: { code: string; state: string; organizationId: string; userId: string }) {
  const db = getDatabase();
  const [oauthState] = await db.select().from(schema.integrationOauthStates).where(and(
    eq(schema.integrationOauthStates.stateHash, hash(input.state)),
    eq(schema.integrationOauthStates.provider, provider),
    eq(schema.integrationOauthStates.organizationId, input.organizationId),
    eq(schema.integrationOauthStates.userId, input.userId),
    isNull(schema.integrationOauthStates.consumedAt),
    gt(schema.integrationOauthStates.expiresAt, new Date()),
  )).limit(1);
  if (!oauthState) throw new Error("This Linear connection request expired or was already used. Start again from Integrations.");
  const [claimed] = await db.update(schema.integrationOauthStates).set({ consumedAt: new Date() }).where(and(
    eq(schema.integrationOauthStates.id, oauthState.id), isNull(schema.integrationOauthStates.consumedAt),
  )).returning({ id: schema.integrationOauthStates.id });
  if (!claimed) throw new Error("This Linear connection request was already completed. Start again from Integrations.");
  const verifier = decryptIntegrationSecret({ encrypted: oauthState.encryptedCodeVerifier, iv: oauthState.verifierIv, tag: oauthState.verifierTag });
  const env = getLinearOauthEnv();
  const tokens = await exchangeToken(new URLSearchParams({
    code: input.code,
    redirect_uri: env.LINEAR_REDIRECT_URI,
    client_id: env.LINEAR_CLIENT_ID,
    client_secret: env.LINEAR_CLIENT_SECRET,
    code_verifier: verifier,
    grant_type: "authorization_code",
  }));
  const workspace = workspaceSchema.parse(await graphql<unknown>(tokens.access_token, `query HappyMorseLinearWorkspace {
    organization { id name }
    teams(first: 100) { nodes { id name key } }
  }`));
  const values = {
    externalWorkspaceId: workspace.organization.id,
    externalWorkspaceName: workspace.organization.name,
    ...accessTokenFields(tokens.access_token),
    ...authorizationRefreshTokenFields(tokens.refresh_token),
    tokenExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1_000) : null,
    scopes: tokenScopes(tokens.scope),
    metadata: { teams: workspace.teams.nodes },
    status: "connected",
    connectedByUserId: input.userId,
    connectedAt: new Date(),
    lastSyncStatus: "pending",
    lastSyncError: null,
    updatedAt: new Date(),
  };
  const [connection] = await db.insert(schema.integrationConnections).values({
    organizationId: input.organizationId, provider, ...values,
  }).onConflictDoUpdate({
    target: [schema.integrationConnections.organizationId, schema.integrationConnections.provider],
    set: values,
  }).returning({ id: schema.integrationConnections.id });
  return { connectionId: connection.id, workspaceName: workspace.organization.name };
}

async function getLinearConnection(organizationId: string) {
  const [connection] = await getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider),
  )).limit(1);
  return connection ?? null;
}

export async function getLinearConnectionSummary(organizationId: string) {
  const connection = await getLinearConnection(organizationId);
  if (!connection) return { connected: false as const, status: "disconnected", connectionHealth: { status: "disconnected" }, teams: [] };
  const metadata = connection.metadata as { teams?: Array<{ id: string; name: string; key: string }> };
  const runId = connection.metadata.syncRunId;
  const [[run], semanticRows] = await Promise.all([
    typeof runId === "string" ? getDatabase().select().from(schema.integrationSyncRuns).where(and(
      eq(schema.integrationSyncRuns.id, runId), eq(schema.integrationSyncRuns.connectionId, connection.id), eq(schema.integrationSyncRuns.organizationId, organizationId),
    )).limit(1) : Promise.resolve([]),
    getDatabase().select({ status: schema.productContextItems.processingStatus }).from(schema.productContextItems).where(and(
      eq(schema.productContextItems.organizationId, organizationId),
      eq(schema.productContextItems.source, provider),
    )),
  ]);
  const result = run ? run.result as LinearSyncResult : null;
  const legacyCanonicalStatus = connection.lastSyncStatus === "failed" ? "failed"
    : connection.lastSyncStatus === "completed_with_warnings" ? "completed_with_warnings"
      : connection.lastSyncStatus === "completed" ? "completed" : connection.lastSyncStatus ?? "idle";
  const canonicalSync = result ? {
    status: result.canonicalStatus ?? legacyCanonicalStatus,
    itemsFound: result.itemsFound,
    itemsCreated: result.itemsCreated ?? result.itemsImported,
    itemsUpdated: result.itemsUpdated,
    itemsUnchanged: result.itemsUnchanged,
    canonicalFailures: result.canonicalFailures ?? 0,
    startedAt: result.startedAt ?? null,
    completedAt: result.canonicalCompletedAt ?? result.completedAt ?? null,
    errorSummary: result.errorSummary ?? null,
  } : { status: legacyCanonicalStatus, itemsFound: 0, itemsCreated: 0, itemsUpdated: 0, itemsUnchanged: 0, canonicalFailures: 0, startedAt: null, completedAt: null, errorSummary: null };
  const semanticCounts = {
    pending: semanticRows.filter((item) => ["pending", "processing"].includes(item.status)).length,
    indexed: semanticRows.filter((item) => item.status === "complete").length,
    failed: semanticRows.filter((item) => item.status === "failed").length,
  };
  const semanticIndexing = {
    status: semanticCounts.failed > 0 ? "failed" as const : semanticCounts.pending > 0 ? "pending" as const : "indexed" as const,
    ...semanticCounts,
  };
  return {
    connected: connection.status === "connected",
    id: connection.id,
    workspaceName: connection.externalWorkspaceName,
    status: connection.status,
    connectionHealth: { status: connection.status },
    canonicalSync,
    semanticIndexing,
    lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: connection.lastSyncStatus,
    lastSyncResult: result,
    lastSyncError: canonicalSync.status === "failed" ? "Linear sync failed. Try Sync now." : canonicalSync.errorSummary,
    teams: Array.isArray(metadata.teams) ? metadata.teams : [],
  };
}

function contextType(issue: z.infer<typeof issueSchema>) {
  if (issue.labels.nodes.some((label) => /(^|\s)bugs?(\s|$)/i.test(label.name))) return "known_bug";
  if (["backlog", "unstarted"].includes(issue.state.type.toLowerCase())) return "backlog_item";
  return "existing_work";
}

function normalizeLinearIssue(issue: z.infer<typeof issueSchema>, areaId: string) {
  const title = issue.title.normalize("NFKC").replace(/\s+/g, " ").trim();
  return {
    source: provider,
    externalId: issue.id,
    type: contextType(issue),
    title,
    description: issue.description?.normalize("NFKC").trim() || title,
    status: issue.state.name.normalize("NFKC").replace(/\s+/g, " ").trim(),
    productAreaId: areaId,
    url: issue.url,
    sourceCreatedAt: new Date(issue.createdAt),
    sourceUpdatedAt: new Date(issue.updatedAt),
    metadata: {
      sourceType: "linear_issue",
      identifier: issue.identifier,
      team: issue.team,
      state: issue.state,
      project: issue.project ?? null,
      assignee: issue.assignee ?? null,
      labels: issue.labels.nodes,
      priority: issue.priority ?? 0,
      priorityLabel: issue.priorityLabel ?? null,
      estimate: issue.estimate ?? null,
      dueDate: issue.dueDate ?? null,
      cycle: issue.cycle ? { number: issue.cycle.number, name: issue.cycle.name ?? null, startsAt: issue.cycle.startsAt, endsAt: issue.cycle.endsAt } : null,
    },
  };
}

export async function syncLinearConnection(connectionId: string, organizationId: string, runId: string) {
  const db = getDatabase();
  const [connection] = await db.select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.id, connectionId), eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider),
  )).limit(1);
  if (!connection) throw new Error("The Linear connection was not found");
  if (connection.status !== "connected") throw new Error("Reconnect Linear before syncing");
  await db.update(schema.integrationConnections).set({ lastSyncStatus: "syncing", lastSyncError: null, updatedAt: new Date() })
    .where(currentSync(connectionId, organizationId, runId));
  const [persistedRun] = await db.select({ result: schema.integrationSyncRuns.result }).from(schema.integrationSyncRuns).where(and(
    eq(schema.integrationSyncRuns.id, runId),
    eq(schema.integrationSyncRuns.connectionId, connectionId),
    eq(schema.integrationSyncRuns.organizationId, organizationId),
  )).limit(1);
  const result = emptySyncResult(runId);
  const persistedResult = persistedRun?.result as Partial<LinearSyncResult> | undefined;
  if (persistedResult?.startedAt) result.startedAt = persistedResult.startedAt;
  result.canonicalStatus = "syncing";
  try {
    await db.update(schema.integrationSyncRuns).set({ status: "syncing", result, updatedAt: new Date() }).where(and(eq(schema.integrationSyncRuns.id, runId), eq(schema.integrationSyncRuns.organizationId, organizationId)));
    const accessToken = await freshAccessToken(connection);
    let cursor: string | null = null;
    let hasNextPage = true;
    const itemIds: string[] = [];
    const seen = new Set<string>();
    const teams = workspaceSchema.shape.teams.parse((await graphql<{ teams: unknown }>(accessToken, `query HappyMorseLinearTeams {
      teams(first: 100) { nodes { id name key } }
    }`)).teams).nodes;
    // After one complete sync, only issues changed since the last successful sync are fetched
    // (with a small overlap for clock skew). The first sync imports everything.
    const syncedThrough = typeof connection.metadata.syncedThrough === "string" ? new Date(connection.metadata.syncedThrough) : null;
    const fieldsCurrent = connection.metadata.issueFieldsVersion === issueFieldsVersion;
    const filter = fieldsCurrent && syncedThrough && !Number.isNaN(syncedThrough.getTime())
      ? { updatedAt: { gt: new Date(syncedThrough.getTime() - 5 * 60_000).toISOString() } }
      : undefined;
    result.syncMode = filter ? "incremental" : "full";
    while (hasNextPage) {
      const page: any = await graphql(accessToken, `query HappyMorseLinearSync($after: String, $filter: IssueFilter) {
        issues(first: 100, after: $after, filter: $filter) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id identifier title description url createdAt updatedAt
            state { id name type }
            team { id name key }
            project { id name targetDate }
            assignee { id name }
            labels { nodes { id name } }
            ${planningFields}
          }
        }
      }`, { after: cursor, filter });
      const parsed = z.object({
        issues: z.object({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }), nodes: z.array(issueSchema) }),
      }).parse(page);
      for (const issue of parsed.issues.nodes) {
        if (seen.has(issue.id)) continue;
        seen.add(issue.id);
        result.itemsFound += 1;
        try {
          await recordExternalIssueState({ organizationId, provider, externalId: issue.id, name: issue.state.name, type: linearStateType(issue.state.type) });
          const [previous] = await db.select().from(schema.productContextItems).where(and(
            eq(schema.productContextItems.organizationId, organizationId), eq(schema.productContextItems.source, provider), eq(schema.productContextItems.externalId, issue.id),
          )).limit(1);
          const [area] = await db.insert(schema.productAreas).values({
            organizationId, name: issue.team.name, description: `Linear team ${issue.team.key}`, createdByUserId: connection.connectedByUserId,
          }).onConflictDoUpdate({ target: [schema.productAreas.organizationId, schema.productAreas.name], set: { updatedAt: new Date() } })
            .returning({ id: schema.productAreas.id });
          const canonical = normalizeLinearIssue(issue, area.id);
          const previousMetadata = previous?.metadata ?? {};
          const metadataChanged = Boolean(previous) && stableMetadata([
            previousMetadata.sourceType, previousMetadata.identifier, previousMetadata.team, previousMetadata.state,
            previousMetadata.project, previousMetadata.assignee, previousMetadata.labels,
            previousMetadata.priority, previousMetadata.estimate, previousMetadata.dueDate, previousMetadata.cycle,
          ]) !== stableMetadata([
            canonical.metadata.sourceType, canonical.metadata.identifier, canonical.metadata.team, canonical.metadata.state,
            canonical.metadata.project, canonical.metadata.assignee, canonical.metadata.labels,
            canonical.metadata.priority, canonical.metadata.estimate, canonical.metadata.dueDate, canonical.metadata.cycle,
          ]);
          const semanticChanged = !previous || previous.title !== canonical.title || previous.description !== canonical.description
            || previous.status !== canonical.status || previous.type !== canonical.type || previous.productAreaId !== canonical.productAreaId
            || (previousMetadata.team as { name?: string } | undefined)?.name !== issue.team.name;
          const needsIndexing = semanticChanged;
          const previousRun = previousMetadata.linearSync as { runId?: string; action?: string } | undefined;
          const action = previousRun?.runId === runId ? previousRun.action : !previous ? "imported"
            : semanticChanged || metadataChanged || previous.url !== canonical.url || previous.sourceUpdatedAt?.toISOString() !== canonical.sourceUpdatedAt.toISOString()
              ? "updated" : "unchanged";
          const values = {
            ...canonical,
            processingStatus: needsIndexing ? "pending" : previous?.processingStatus ?? "pending",
            processingError: needsIndexing ? null : previous?.processingError ?? null,
            metadata: { ...canonical.metadata, linearSync: { runId, action, ingestedAt: new Date().toISOString() } },
            updatedAt: new Date(),
          };
          const [item] = await db.insert(schema.productContextItems).values({
            organizationId, createdByUserId: connection.connectedByUserId, ...values,
          }).onConflictDoUpdate({
            target: [schema.productContextItems.organizationId, schema.productContextItems.source, schema.productContextItems.externalId], set: values,
          }).returning({ id: schema.productContextItems.id });
          if (needsIndexing) await markLinearItemSemanticPending(organizationId, item.id, area.id);
          if (action === "imported") {
            result.itemsImported += 1;
            result.itemsCreated += 1;
          } else if (action === "updated") result.itemsUpdated += 1;
          else result.itemsUnchanged += 1;
          if (needsIndexing) itemIds.push(item.id);
        } catch {
          result.canonicalFailures += 1;
          result.canonicalFailedItems.push({ externalId: issue.id, reason: "This Linear item could not be saved to Happy Morse." });
        }
      }
      cursor = parsed.issues.pageInfo.endCursor;
      hasNextPage = parsed.issues.pageInfo.hasNextPage && Boolean(cursor);
    }
    result.canonicalCompletedAt = new Date().toISOString();
    result.canonicalStatus = result.itemsFound > 0 && result.canonicalFailures === result.itemsFound
      ? "failed"
      : result.canonicalFailures > 0 ? "completed_with_warnings" : "completed";
    result.indexingPending = itemIds.length;
    result.errorSummary = result.canonicalFailures > 0
      ? `${result.canonicalFailures} Linear item${result.canonicalFailures === 1 ? "" : "s"} could not be saved.`
      : null;
    if (result.canonicalStatus === "failed") throw new Error("Linear canonical records could not be saved");
    await db.update(schema.integrationSyncRuns).set({ status: itemIds.length > 0 ? "indexing" : "syncing", result, updatedAt: new Date() }).where(eq(schema.integrationSyncRuns.id, runId));
    await db.update(schema.integrationConnections).set({
      lastSyncStatus: "indexing", lastSyncError: null,
      metadata: sql`${schema.integrationConnections.metadata} || ${JSON.stringify({ teams })}::jsonb`, updatedAt: new Date(),
    }).where(currentSync(connectionId, organizationId, runId));
    return { connectionId: connection.id, organizationId, itemIds: result.itemsFound === 0 ? [] : [...new Set(itemIds)], ...result };
  } catch (error) {
    const errorSummary = "Linear canonical sync failed before all records could be saved.";
    const failedResult = { ...result, canonicalStatus: "failed" as const, completedAt: new Date().toISOString(), errorSummary, outcome: "FAILED" as const };
    await db.update(schema.integrationSyncRuns).set({ status: "failed", result: failedResult, updatedAt: new Date() }).where(eq(schema.integrationSyncRuns.id, runId));
    await db.update(schema.integrationConnections).set({
      status: requiresLinearReauthorization(error) ? "reauth_required" : connection.status,
      lastSyncStatus: "failed", lastSyncError: errorSummary, updatedAt: new Date(),
    }).where(currentSync(connectionId, organizationId, runId));
    throw error;
  }
}

// A sync that has not reported progress for this long is treated as abandoned (for example the
// worker was down), so it can no longer block every future sync.
const staleSyncMs = 30 * 60_000;

export async function requestLinearSync(organizationId: string) {
  const connection = await getLinearConnection(organizationId);
  if (!connection || connection.status !== "connected") throw new Error("Reconnect Linear before syncing");
  const inProgress = ["pending", "syncing", "indexing"].includes(connection.lastSyncStatus || "");
  if (inProgress && connection.updatedAt.getTime() > Date.now() - staleSyncMs) {
    return { connectionId: connection.id, organizationId, alreadyQueued: true as const };
  }
  const [claimed] = await getDatabase().update(schema.integrationConnections).set({ lastSyncStatus: "pending", lastSyncError: null, updatedAt: new Date() })
    .where(and(eq(schema.integrationConnections.id, connection.id), eq(schema.integrationConnections.organizationId, organizationId),
      eq(schema.integrationConnections.status, "connected"),
      or(
        isNull(schema.integrationConnections.lastSyncStatus),
        notInArray(schema.integrationConnections.lastSyncStatus, ["pending", "syncing", "indexing"]),
        lt(schema.integrationConnections.updatedAt, new Date(Date.now() - staleSyncMs)),
      ),
    )).returning({ id: schema.integrationConnections.id });
  if (!claimed) return { connectionId: connection.id, organizationId, alreadyQueued: true as const };
  return { connectionId: connection.id, organizationId, alreadyQueued: false as const };
}

export async function failLinearSyncDispatch(connectionId: string, organizationId: string, _error: unknown, runId?: string) {
  // The dispatcher owns the run ID; legacy callers must not overwrite a newer run.
  if (!runId) return;
  const result = emptySyncResult(runId);
  result.canonicalStatus = "failed";
  result.completedAt = new Date().toISOString();
  result.errorSummary = "Linear sync could not be queued.";
  result.outcome = "FAILED";
  await getDatabase().update(schema.integrationSyncRuns).set({ status: "failed", result, updatedAt: new Date() }).where(eq(schema.integrationSyncRuns.id, runId));
  await getDatabase().update(schema.integrationConnections).set({
    lastSyncStatus: "failed",
    lastSyncError: result.errorSummary,
    updatedAt: new Date(),
  }).where(currentSync(connectionId, organizationId, runId));
}

export async function finishLinearSemanticSync(connectionId: string, organizationId: string, input: LinearSyncResult) {
  const result = { ...input, failedItems: [...new Map(input.failedItems.map((item) => [item.itemId, item])).values()] };
  result.indexingFailures = result.failedItems.length;
  result.indexingSucceeded = result.itemsIndexed;
  result.indexingFailed = result.indexingFailures;
  result.indexingPending = Math.max(0, result.indexingPending - result.indexingSucceeded - result.indexingFailed);
  result.semanticStatus = result.indexingFailed > 0 ? "failed" : result.indexingPending > 0 ? "pending" : "indexed";
  result.completedAt = new Date().toISOString();
  const canonicalFailed = result.canonicalStatus === "failed";
  const warnings = !canonicalFailed && (result.canonicalFailures > 0 || result.indexingFailed > 0 || result.indexingPending > 0);
  result.outcome = canonicalFailed ? "FAILED" : warnings ? "SUCCESS_WITH_WARNINGS" : "SUCCESS";
  const status = canonicalFailed ? "failed" : warnings ? "completed_with_warnings" : "completed";
  await getDatabase().transaction(async (tx) => {
    await tx.update(schema.integrationSyncRuns).set({ status, result, updatedAt: new Date() }).where(and(eq(schema.integrationSyncRuns.id, input.runId), eq(schema.integrationSyncRuns.organizationId, organizationId), eq(schema.integrationSyncRuns.connectionId, connectionId)));
    await tx.update(schema.integrationConnections).set({
      lastSyncStatus: status,
      lastSyncError: result.errorSummary,
      lastSyncAt: canonicalFailed ? sql`${schema.integrationConnections.lastSyncAt}` : new Date(),
      // Only a sync whose canonical records all saved can advance the incremental cursor.
      ...(result.canonicalStatus === "completed"
        ? { metadata: sql`${schema.integrationConnections.metadata} || ${JSON.stringify({ syncedThrough: result.startedAt, issueFieldsVersion })}::jsonb` }
        : {}),
      updatedAt: new Date(),
    }).where(currentSync(connectionId, organizationId, input.runId));
  });
  return { ...result, status };
}

export async function disconnectLinear(organizationId: string) {
  const connection = await getLinearConnection(organizationId);
  if (!connection) return { disconnected: true };
  let token: string | null = null;
  try { token = storedSecret(connection, "access"); } catch { token = null; }
  if (token) {
    try {
      await fetch(revokeEndpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, token_type_hint: "access_token" }),
        cache: "no-store",
      });
    } catch { /* Local credential removal must still complete if remote revocation is unavailable. */ }
  }
  await getDatabase().update(schema.integrationConnections).set({
    status: "disconnected", encryptedAccessToken: null, accessTokenIv: null, accessTokenTag: null,
    encryptedRefreshToken: null, refreshTokenIv: null, refreshTokenTag: null, tokenExpiresAt: null,
    updatedAt: new Date(),
  }).where(and(eq(schema.integrationConnections.id, connection.id), eq(schema.integrationConnections.organizationId, organizationId)));
  return { disconnected: true };
}

export function verifyLinearWebhook(input: { rawBody: string; signature: string | null; timestamp: string | number | null }) {
  const secret = getLinearWebhookEnv().LINEAR_WEBHOOK_SECRET;
  if (!input.signature || !/^[0-9a-f]+$/i.test(input.signature)) return false;
  const expected = createHmac("sha256", secret).update(input.rawBody).digest("hex");
  const supplied = Buffer.from(input.signature, "hex");
  const calculated = Buffer.from(expected, "hex");
  if (supplied.length !== calculated.length || !timingSafeEqual(supplied, calculated)) return false;
  const timestamp = Number(input.timestamp);
  return Number.isFinite(timestamp) && Math.abs(Date.now() - timestamp) <= 60_000;
}

// Linear delivers one webhook per workspace, but several Happy Morse workspaces can be connected to the
// same Linear workspace. Every connected one is returned, so a change reaches all of them rather than
// whichever row the database happened to return first.
export async function acceptLinearWebhook(input: { deliveryId: string; eventType: string; workspaceId: string | null }) {
  const db = getDatabase();
  const [created] = await db.insert(schema.integrationWebhookEvents).values({
    provider, deliveryId: input.deliveryId, externalWorkspaceId: input.workspaceId, eventType: input.eventType,
  }).onConflictDoNothing().returning({ id: schema.integrationWebhookEvents.id });
  if (!created) return { duplicate: true as const, organizationIds: [] as string[] };
  const connections = input.workspaceId ? await db.select({ organizationId: schema.integrationConnections.organizationId })
    .from(schema.integrationConnections).where(and(
      eq(schema.integrationConnections.provider, provider),
      eq(schema.integrationConnections.externalWorkspaceId, input.workspaceId),
      eq(schema.integrationConnections.status, "connected"),
    )) : [];
  return { duplicate: false as const, eventId: created.id, organizationIds: connections.map((connection) => connection.organizationId) };
}

export async function completeLinearWebhook(eventId: string, error?: unknown) {
  await getDatabase().update(schema.integrationWebhookEvents).set({
    status: error ? "failed" : "queued", error: error ? safeMessage(error, "Webhook could not be queued") : null, processedAt: new Date(),
  }).where(eq(schema.integrationWebhookEvents.id, eventId));
}

async function clearLinearCredentials(connectionId: string, error: string) {
  await getDatabase().update(schema.integrationConnections).set({
    status: "disconnected", encryptedAccessToken: null, accessTokenIv: null, accessTokenTag: null,
    encryptedRefreshToken: null, refreshTokenIv: null, refreshTokenTag: null, tokenExpiresAt: null,
    lastSyncStatus: "failed", lastSyncError: error, updatedAt: new Date(),
  }).where(eq(schema.integrationConnections.id, connectionId));
}

// Linear's revocation webhook names the workspace, not the authorization that was revoked, and several
// Happy Morse workspaces can share one Linear workspace. Each token is tried before anything is cleared,
// so revoking one workspace's access no longer disconnects the others.
export async function reconcileLinearRevocation(externalWorkspaceId: string) {
  const connections = await getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.provider, provider),
    eq(schema.integrationConnections.externalWorkspaceId, externalWorkspaceId),
    eq(schema.integrationConnections.status, "connected"),
  ));
  let revoked = 0;
  for (const connection of connections) {
    try {
      await graphql<{ viewer: { id: string } }>(await freshAccessToken(connection), "query HappyMorseLinearAccessCheck { viewer { id } }");
    } catch (error) {
      // Only a rejected token disconnects a workspace; a network or rate-limit failure leaves it alone.
      if (!requiresLinearReauthorization(error)) continue;
      await clearLinearCredentials(connection.id, "Linear access was revoked. Reconnect Linear.");
      revoked += 1;
    }
  }
  return { checked: connections.length, revoked };
}

const linearPriority: Record<DeliveryPlanForProvider["priority"], number> = { urgent: 1, high: 2, medium: 3, low: 4 };
const issueFields = `id identifier title description url createdAt updatedAt state { id name type } team { id name key } labels { nodes { id name } } ${planningFields}`;

// Teams and active projects a PM can send approved work to.
export async function getLinearDestinations(organizationId: string) {
  const connection = await getLinearConnection(organizationId);
  if (!connection || connection.status !== "connected") return { connected: false as const, teams: [], projects: [] };
  const accessToken = await freshAccessToken(connection);
  const data = await graphql<{ teams: { nodes: Array<{ id: string; name: string; key: string }> }; projects: { nodes: Array<{ id: string; name: string; completedAt: string | null; canceledAt: string | null; teams: { nodes: Array<{ id: string }> } }> } }>(accessToken, `query HappyMorseLinearDestinations {
    teams(first: 100) { nodes { id name key } }
    projects(first: 100) { nodes { id name completedAt canceledAt teams { nodes { id } } } }
  }`);
  return {
    connected: true as const,
    teams: data.teams.nodes,
    projects: data.projects.nodes.filter((project) => !project.completedAt && !project.canceledAt)
      .map((project) => ({ id: project.id, name: project.name, teamIds: project.teams.nodes.map((team) => team.id) })),
  };
}

async function createLinearIssueIdempotently(accessToken: string, id: string, input: Record<string, unknown>) {
  const returnedIssueSchema = issueSchema.omit({ project: true, assignee: true });
  try {
    const result = await graphql<unknown>(accessToken, `mutation HappyMorseCreateIssue($input: IssueCreateInput!) {
      issueCreate(input: $input) { success issue { ${issueFields} } }
    }`, { input: { id, ...input } });
    const created = z.object({ issueCreate: z.object({ success: z.boolean(), issue: returnedIssueSchema.nullable() }) }).parse(result);
    if (created.issueCreate.success && created.issueCreate.issue) return created.issueCreate.issue;
  } catch (error) {
    // A retry after a timeout: the issue may already exist under the same client-generated id.
    const existing = await graphql<unknown>(accessToken, `query HappyMorseLinearIssue($id: String!) { issue(id: $id) { ${issueFields} } }`, { id }).catch(() => null);
    const issue = existing ? z.object({ issue: returnedIssueSchema.nullable() }).parse(existing).issue : null;
    if (issue) return issue;
    throw error;
  }
  throw new Error("Linear did not create the issue");
}

type DeliveryPlanForProvider = Pick<DeliveryPlan, "entityType" | "entityId" | "opportunityId" | "priority" | "parent" | "children">;

// Creates one parent issue and a sub-issue per planned ticket. Only runs after an explicit PM approval.
export async function publishPlanToLinear(input: { organizationId: string; userId: string; plan: DeliveryPlanForProvider; teamId: string; projectId?: string | null }) {
  const connection = await getLinearConnection(input.organizationId);
  if (!connection || connection.status !== "connected") throw new Error("Connect Linear in Integrations first.");
  const destinations = await getLinearDestinations(input.organizationId);
  if (!destinations.teams.some((team) => team.id === input.teamId)) throw new Error("Choose a team from the connected Linear workspace");
  if (input.projectId && !destinations.projects.some((project) => project.id === input.projectId)) throw new Error("Choose an active Linear project");
  const accessToken = await freshAccessToken(connection);
  const target = { organizationId: input.organizationId, provider, entityType: input.plan.entityType, entityId: input.plan.entityId };
  const idFor = (itemKey: string) => stableUuid([input.organizationId, provider, input.plan.entityType, input.plan.entityId, itemKey].join(":"));
  const common = { teamId: input.teamId, priority: linearPriority[input.plan.priority], ...(input.projectId ? { projectId: input.projectId } : {}) };
  const db = getDatabase();
  const results: Array<{ itemKey: string; title: string; key: string | null; url: string | null; created: boolean }> = [];
  const contextItemIds: string[] = [];
  try {
    const parentClaim = await claimPublication({ ...target, itemKey: "parent", title: input.plan.parent.title, userId: input.userId });
    let parentId: string;
    if (parentClaim.state === "existing") {
      parentId = parentClaim.externalId;
      results.push({ itemKey: "parent", title: input.plan.parent.title, key: parentClaim.externalKey, url: parentClaim.url, created: false });
    } else {
      try {
        const issue = await createLinearIssueIdempotently(accessToken, idFor("parent"), { ...common, title: input.plan.parent.title, description: input.plan.parent.description });
        const [area] = await db.insert(schema.productAreas).values({
          organizationId: input.organizationId, name: issue.team.name, description: `Linear team ${issue.team.key}`, createdByUserId: input.userId,
        }).onConflictDoUpdate({ target: [schema.productAreas.organizationId, schema.productAreas.name], set: { updatedAt: new Date() } }).returning({ id: schema.productAreas.id });
        const canonical = normalizeLinearIssue(issue, area!.id);
        const [item] = await db.insert(schema.productContextItems).values({
          organizationId: input.organizationId, createdByUserId: input.userId, ...canonical,
          metadata: { ...canonical.metadata, ingestion: { sourceType: "happymorse_delivery", ingestedAt: new Date().toISOString() } },
        }).onConflictDoUpdate({
          target: [schema.productContextItems.organizationId, schema.productContextItems.source, schema.productContextItems.externalId],
          set: { ...canonical, processingStatus: "pending", processingError: null, updatedAt: new Date() },
        }).returning({ id: schema.productContextItems.id });
        await linkWorkToOpportunity({ organizationId: input.organizationId, opportunityId: input.plan.opportunityId, contextItemId: item!.id });
        await markLinearItemSemanticPending(input.organizationId, item!.id, area!.id);
        await completePublication(parentClaim.id, { externalId: issue.id, externalKey: issue.identifier, url: issue.url, contextItemId: item!.id, metadata: { state: { name: issue.state.name, type: linearStateType(issue.state.type) } } });
        contextItemIds.push(item!.id);
        parentId = issue.id;
        results.push({ itemKey: "parent", title: issue.title, key: issue.identifier, url: issue.url, created: true });
      } catch (error) {
        await failPublication(parentClaim.id, error);
        throw error;
      }
    }
    for (const child of input.plan.children) {
      const itemKey = `child:${child.key}`;
      const claim = await claimPublication({ ...target, itemKey, title: child.title, userId: input.userId });
      if (claim.state === "existing") { results.push({ itemKey, title: child.title, key: claim.externalKey, url: claim.url, created: false }); continue; }
      try {
        const issue = await createLinearIssueIdempotently(accessToken, idFor(itemKey), { ...common, parentId, title: child.title, description: child.description });
        await completePublication(claim.id, { externalId: issue.id, externalKey: issue.identifier, url: issue.url, parentExternalId: parentId, metadata: { state: { name: issue.state.name, type: linearStateType(issue.state.type) } } });
        results.push({ itemKey, title: issue.title, key: issue.identifier, url: issue.url, created: true });
      } catch (error) {
        await failPublication(claim.id, error);
        results.push({ itemKey, title: child.title, key: null, url: null, created: false });
      }
    }
  } catch (error) {
    if (requiresLinearReauthorization(error)) {
      await db.update(schema.integrationConnections).set({ status: "reauth_required", updatedAt: new Date() })
        .where(and(eq(schema.integrationConnections.id, connection.id), eq(schema.integrationConnections.organizationId, input.organizationId)));
      throw new Error("Reconnect Linear to let Happy Morse create issues.");
    }
    throw error;
  }
  return { provider, results, contextItemIds, failed: results.filter((item) => !item.url).length };
}

type Demand = {
  feedbackCount: number;
  accountCount: number;
  totalArr: number;
  currency: string | null;
  quotes: Array<{ text: string; customerName: string; company: string; arr: number | null; occurredAt: Date }>;
};

function money(value: number, currency: string | null) {
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  return value >= 1_000_000 ? `${symbol}${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${symbol}${Math.round(value / 1_000)}k` : `${symbol}${Math.round(value)}`;
}

// Customer demand behind an Opportunity or a linked work item, counted once per account.
export async function evidenceDemand(input: { organizationId: string; opportunityId?: string; contextItemId?: string }): Promise<Demand> {
  const link = input.opportunityId
    ? sql`JOIN opportunity_feedback l ON l.feedback_id = f.id AND l.opportunity_id = ${input.opportunityId}`
    : sql`JOIN feedback_product_context l ON l.feedback_id = f.id AND l.context_item_id = ${input.contextItemId ?? null}`;
  const result = await getDatabase().execute(sql`
    SELECT f.feedback_text, f.customer_name, f.company, f.occurred_at, f.account_id, a.arr, a.currency
    FROM feedback f ${link}
    LEFT JOIN customer_accounts a ON a.id = f.account_id
    WHERE f.organization_id = ${input.organizationId} AND f.deleted_at IS NULL
    ORDER BY a.arr DESC NULLS LAST, f.occurred_at DESC`);
  const accounts = new Map<string, { arr: number | null; currency: string | null }>();
  for (const row of result.rows) {
    const key = String(row.account_id ?? String(row.company).trim().toLowerCase());
    if (!accounts.has(key)) accounts.set(key, { arr: row.arr === null ? null : Number(row.arr), currency: row.currency as string | null });
  }
  const values = [...accounts.values()];
  return {
    feedbackCount: result.rows.length,
    accountCount: accounts.size,
    totalArr: values.reduce((sum, account) => sum + (account.arr ?? 0), 0),
    currency: values.find((account) => account.currency)?.currency ?? null,
    quotes: result.rows.slice(0, 5).map((row) => ({
      text: String(row.feedback_text), customerName: String(row.customer_name), company: String(row.company),
      arr: row.arr === null ? null : Number(row.arr), occurredAt: new Date(String(row.occurred_at)),
    })),
  };
}

export function evidenceMarkdown(demand: Demand) {
  const headline = `**${demand.feedbackCount} customer ${demand.feedbackCount === 1 ? "request" : "requests"} from ${demand.accountCount} ${demand.accountCount === 1 ? "account" : "accounts"}${demand.totalArr > 0 ? ` totalling ${money(demand.totalArr, demand.currency)} ARR` : ""}.**`;
  const quotes = demand.quotes.map((quote) => `> ${quote.text.replace(/\s+/g, " ").slice(0, 280)}\n> — ${quote.customerName}, ${quote.company}${quote.arr ? ` (${money(quote.arr, demand.currency)} ARR)` : ""}`).join("\n\n");
  return `## Customer evidence (Happy Morse)\n\n${headline}\n\n${quotes}\n\n_Updated ${new Date().toISOString().slice(0, 10)} after PM approval._`;
}

// Posts (or updates) one evidence comment on the linked Linear issue. Only runs on an explicit PM action.
export async function pushLinearEvidenceSummary(input: { organizationId: string; userId: string; contextItemId: string; approvalConfirmed: boolean }) {
  if (!input.approvalConfirmed || !input.userId) throw new Error("Confirm this external action before updating Linear");
  const db = getDatabase();
  const [item] = await db.select().from(schema.productContextItems).where(and(
    eq(schema.productContextItems.organizationId, input.organizationId), eq(schema.productContextItems.id, input.contextItemId),
  )).limit(1);
  if (!item || item.source !== provider || !item.externalId) throw new Error("This work item is not linked to a Linear issue");
  const connection = await getLinearConnection(input.organizationId);
  if (!connection || connection.status !== "connected") throw new Error("Reconnect Linear before updating work");
  const demand = await evidenceDemand({ organizationId: input.organizationId, contextItemId: item.id });
  if (demand.feedbackCount === 0) throw new Error("No customer evidence is linked to this issue yet");
  const body = evidenceMarkdown(demand);
  const accessToken = await freshAccessToken(connection);
  const previous = item.metadata.happymorseEvidence as { commentId?: string } | undefined;
  let commentId = previous?.commentId ?? null;
  try {
    if (commentId) {
      const updated: any = await graphql(accessToken, `mutation HappyMorseEvidenceUpdate($id: String!, $input: CommentUpdateInput!) {
        commentUpdate(id: $id, input: $input) { success comment { id } }
      }`, { id: commentId, input: { body } });
      if (!updated.commentUpdate?.success) commentId = null;
    }
    if (!commentId) {
      const created: any = await graphql(accessToken, `mutation HappyMorseEvidenceCreate($input: CommentCreateInput!) {
        commentCreate(input: $input) { success comment { id } }
      }`, { input: { issueId: item.externalId, body } });
      if (!created.commentCreate?.success) throw new Error("Linear did not accept the evidence comment");
      commentId = String(created.commentCreate.comment.id);
    }
  } catch (error) {
    if (requiresLinearReauthorization(error)) {
      await db.update(schema.integrationConnections).set({ status: "reauth_required", updatedAt: new Date() })
        .where(and(eq(schema.integrationConnections.id, connection.id), eq(schema.integrationConnections.organizationId, input.organizationId)));
      throw new Error("Reconnect Linear to allow Happy Morse to add evidence comments");
    }
    throw error;
  }
  const pushed = { commentId, pushedAt: new Date().toISOString(), pushedByUserId: input.userId, feedbackCount: demand.feedbackCount, accountCount: demand.accountCount, totalArr: demand.totalArr };
  await db.update(schema.productContextItems).set({
    metadata: sql`${schema.productContextItems.metadata} || ${JSON.stringify({ happymorseEvidence: pushed })}::jsonb`,
    updatedAt: new Date(),
  }).where(eq(schema.productContextItems.id, item.id));
  return { ...pushed, url: item.url };
}

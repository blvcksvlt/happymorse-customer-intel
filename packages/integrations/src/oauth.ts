import { createHash, randomBytes } from "node:crypto";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq, gt, isNull } from "drizzle-orm";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./crypto";

// Shared plumbing for OAuth integrations: one-time state, encrypted tokens, and one connection per
// workspace and provider. Each customer workspace authorizes Happy Morse's app; no customer enters keys.

export type IntegrationProvider = "linear" | "intercom" | "slack" | "jira" | "notion";
export type Connection = typeof schema.integrationConnections.$inferSelect;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export class IntegrationRequestError extends Error {
  constructor(public readonly provider: IntegrationProvider, public readonly status: number, message: string) {
    super(message);
    this.name = "IntegrationRequestError";
  }
}

export function requiresReauthorization(error: unknown) {
  return error instanceof IntegrationRequestError && [401, 403].includes(error.status);
}

export async function createOauthState(input: { provider: IntegrationProvider; organizationId: string; userId: string }) {
  const state = randomBytes(32).toString("base64url");
  // These providers do not use PKCE; the verifier column holds an unused random value.
  const placeholder = encryptIntegrationSecret(randomBytes(16).toString("base64url"));
  await getDatabase().insert(schema.integrationOauthStates).values({
    organizationId: input.organizationId, userId: input.userId, provider: input.provider, stateHash: hash(state),
    encryptedCodeVerifier: placeholder.encrypted, verifierIv: placeholder.iv, verifierTag: placeholder.tag,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  return state;
}

export async function claimOauthState(input: { provider: IntegrationProvider; state: string; organizationId: string; userId: string }) {
  const [claimed] = await getDatabase().update(schema.integrationOauthStates).set({ consumedAt: new Date() }).where(and(
    eq(schema.integrationOauthStates.stateHash, hash(input.state)),
    eq(schema.integrationOauthStates.provider, input.provider),
    eq(schema.integrationOauthStates.organizationId, input.organizationId),
    eq(schema.integrationOauthStates.userId, input.userId),
    isNull(schema.integrationOauthStates.consumedAt),
    gt(schema.integrationOauthStates.expiresAt, new Date()),
  )).returning({ id: schema.integrationOauthStates.id });
  if (!claimed) throw new Error("This connection request expired or was already used. Start again from Integrations.");
}

export async function saveConnection(input: {
  provider: IntegrationProvider; organizationId: string; userId: string; workspaceId: string; workspaceName: string;
  accessToken: string; refreshToken?: string | null; expiresIn?: number | null; scopes?: string[]; metadata?: Record<string, unknown>;
}) {
  const access = encryptIntegrationSecret(input.accessToken);
  const refresh = input.refreshToken ? encryptIntegrationSecret(input.refreshToken) : null;
  const values = {
    externalWorkspaceId: input.workspaceId, externalWorkspaceName: input.workspaceName,
    encryptedAccessToken: access.encrypted, accessTokenIv: access.iv, accessTokenTag: access.tag,
    encryptedRefreshToken: refresh?.encrypted ?? null, refreshTokenIv: refresh?.iv ?? null, refreshTokenTag: refresh?.tag ?? null,
    tokenExpiresAt: input.expiresIn ? new Date(Date.now() + input.expiresIn * 1_000) : null,
    scopes: input.scopes ?? [], metadata: input.metadata ?? {}, status: "connected", connectedByUserId: input.userId, connectedAt: new Date(),
    lastSyncStatus: "pending", lastSyncError: null, updatedAt: new Date(),
  };
  const [connection] = await getDatabase().insert(schema.integrationConnections).values({ organizationId: input.organizationId, provider: input.provider, ...values })
    .onConflictDoUpdate({ target: [schema.integrationConnections.organizationId, schema.integrationConnections.provider], set: values })
    .returning();
  return connection!;
}

export async function getConnection(organizationId: string, provider: IntegrationProvider) {
  const [connection] = await getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider),
  )).limit(1);
  return connection ?? null;
}

export async function requireConnection(organizationId: string, provider: IntegrationProvider, label: string) {
  const connection = await getConnection(organizationId, provider);
  if (!connection || connection.status !== "connected") throw new Error(`Connect ${label} in Integrations first.`);
  return connection;
}

export function storedToken(connection: Connection, kind: "access" | "refresh") {
  const encrypted = kind === "access" ? connection.encryptedAccessToken : connection.encryptedRefreshToken;
  const iv = kind === "access" ? connection.accessTokenIv : connection.refreshTokenIv;
  const tag = kind === "access" ? connection.accessTokenTag : connection.refreshTokenTag;
  if (!encrypted || !iv || !tag) throw new Error("The connection token is unavailable. Reconnect in Integrations.");
  return decryptIntegrationSecret({ encrypted, iv, tag });
}

export async function updateTokens(connection: Connection, input: { accessToken: string; refreshToken?: string | null; expiresIn?: number | null }) {
  const access = encryptIntegrationSecret(input.accessToken);
  const refresh = input.refreshToken ? encryptIntegrationSecret(input.refreshToken) : null;
  await getDatabase().update(schema.integrationConnections).set({
    encryptedAccessToken: access.encrypted, accessTokenIv: access.iv, accessTokenTag: access.tag,
    ...(refresh ? { encryptedRefreshToken: refresh.encrypted, refreshTokenIv: refresh.iv, refreshTokenTag: refresh.tag } : {}),
    tokenExpiresAt: input.expiresIn ? new Date(Date.now() + input.expiresIn * 1_000) : null,
    updatedAt: new Date(),
  }).where(eq(schema.integrationConnections.id, connection.id));
}

export async function updateConnection(connectionId: string, values: Partial<Pick<Connection, "status" | "lastSyncAt" | "lastSyncStatus" | "lastSyncError" | "metadata">>) {
  await getDatabase().update(schema.integrationConnections).set({ ...values, updatedAt: new Date() }).where(eq(schema.integrationConnections.id, connectionId));
}

export async function markReauthorizationRequired(connection: Connection, message: string) {
  await updateConnection(connection.id, { status: "reauth_required", lastSyncStatus: "failed", lastSyncError: message });
}

export async function disconnectConnection(organizationId: string, provider: IntegrationProvider) {
  await getDatabase().update(schema.integrationConnections).set({
    status: "disconnected", encryptedAccessToken: null, accessTokenIv: null, accessTokenTag: null,
    encryptedRefreshToken: null, refreshTokenIv: null, refreshTokenTag: null, updatedAt: new Date(),
  }).where(and(eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider)));
  return { disconnected: true };
}

export async function connectedOrganizations(provider: IntegrationProvider) {
  const rows = await getDatabase().select({ organizationId: schema.integrationConnections.organizationId, metadata: schema.integrationConnections.metadata })
    .from(schema.integrationConnections)
    .where(and(eq(schema.integrationConnections.provider, provider), eq(schema.integrationConnections.status, "connected")));
  return rows;
}

export function connectionSummary(connection: Connection | null) {
  if (!connection) return { connected: false, status: "disconnected", workspaceName: null, lastSyncAt: null, lastSyncStatus: null, lastSyncError: null };
  return {
    connected: connection.status === "connected", status: connection.status, workspaceName: connection.externalWorkspaceName,
    lastSyncAt: connection.lastSyncAt?.toISOString() ?? null, lastSyncStatus: connection.lastSyncStatus, lastSyncError: connection.lastSyncError,
  };
}

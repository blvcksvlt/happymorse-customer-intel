import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getIntercomOauthEnv } from "@happymorse/config";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./crypto";

// Intercom is a continuous feedback source: closed conversations are pulled in and handed to the
// feedback pipeline, which splits each conversation into individual pieces of feedback.

const provider = "intercom";
const apiBase = "https://api.intercom.io";
const apiVersion = "2.11";
const maxConversationsPerSync = 50;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

class IntercomRequestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "IntercomRequestError";
  }
}

async function intercom<T>(accessToken: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${accessToken}`, accept: "application/json", "content-type": "application/json", "Intercom-Version": apiVersion,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) throw new IntercomRequestError(response.status, `Intercom request failed (${response.status})`);
  return (text ? JSON.parse(text) : {}) as T;
}

export async function createIntercomAuthorization(input: { organizationId: string; userId: string }) {
  const env = getIntercomOauthEnv();
  const state = randomBytes(32).toString("base64url");
  // Intercom OAuth has no PKCE; the table's verifier column stores an unused random value.
  const placeholder = encryptIntegrationSecret(randomBytes(16).toString("base64url"));
  await getDatabase().insert(schema.integrationOauthStates).values({
    organizationId: input.organizationId, userId: input.userId, provider, stateHash: hash(state),
    encryptedCodeVerifier: placeholder.encrypted, verifierIv: placeholder.iv, verifierTag: placeholder.tag,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  const url = new URL("https://app.intercom.com/oauth");
  url.searchParams.set("client_id", env.INTERCOM_CLIENT_ID);
  url.searchParams.set("redirect_uri", env.INTERCOM_REDIRECT_URI);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function completeIntercomAuthorization(input: { code: string; state: string; organizationId: string; userId: string }) {
  const db = getDatabase();
  const [claimed] = await db.update(schema.integrationOauthStates).set({ consumedAt: new Date() }).where(and(
    eq(schema.integrationOauthStates.stateHash, hash(input.state)),
    eq(schema.integrationOauthStates.provider, provider),
    eq(schema.integrationOauthStates.organizationId, input.organizationId),
    eq(schema.integrationOauthStates.userId, input.userId),
    isNull(schema.integrationOauthStates.consumedAt),
    gt(schema.integrationOauthStates.expiresAt, new Date()),
  )).returning({ id: schema.integrationOauthStates.id });
  if (!claimed) throw new Error("This Intercom connection request expired or was already used. Start again from Integrations.");
  const env = getIntercomOauthEnv();
  const tokenResponse = await fetch(`${apiBase}/auth/eagle/token`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ code: input.code, client_id: env.INTERCOM_CLIENT_ID, client_secret: env.INTERCOM_CLIENT_SECRET }),
    cache: "no-store",
  });
  if (!tokenResponse.ok) throw new Error("Intercom did not accept the OAuth token request");
  const tokens = z.object({ access_token: z.string().optional(), token: z.string().optional() }).parse(await tokenResponse.json());
  const accessToken = tokens.access_token ?? tokens.token;
  if (!accessToken) throw new Error("Intercom did not return an access token");
  const me = z.object({ app: z.object({ id_code: z.string(), name: z.string() }) }).parse(await intercom(accessToken, "/me"));
  const encrypted = encryptIntegrationSecret(accessToken);
  const values = {
    externalWorkspaceId: me.app.id_code, externalWorkspaceName: me.app.name,
    encryptedAccessToken: encrypted.encrypted, accessTokenIv: encrypted.iv, accessTokenTag: encrypted.tag,
    encryptedRefreshToken: null, refreshTokenIv: null, refreshTokenTag: null, tokenExpiresAt: null,
    scopes: [], metadata: {}, status: "connected", connectedByUserId: input.userId, connectedAt: new Date(),
    lastSyncStatus: "pending", lastSyncError: null, updatedAt: new Date(),
  };
  const [connection] = await db.insert(schema.integrationConnections).values({ organizationId: input.organizationId, provider, ...values })
    .onConflictDoUpdate({ target: [schema.integrationConnections.organizationId, schema.integrationConnections.provider], set: values })
    .returning({ id: schema.integrationConnections.id });
  return { connectionId: connection!.id, workspaceName: me.app.name };
}

export async function getIntercomConnection(organizationId: string) {
  const [connection] = await getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider),
  )).limit(1);
  return connection ?? null;
}

export async function getIntercomConnectionSummary(organizationId: string) {
  const connection = await getIntercomConnection(organizationId);
  if (!connection) return { connected: false, status: "disconnected", workspaceName: null, lastSyncAt: null, lastSyncStatus: null, lastSyncError: null, conversations: 0, feedbackItems: 0 };
  const [counts] = await getDatabase().select({
    conversations: sql<number>`count(*)::int`,
    feedbackItems: sql<number>`coalesce(sum(jsonb_array_length(${schema.sourceDocuments.feedbackIds})), 0)::int`,
  }).from(schema.sourceDocuments).where(and(eq(schema.sourceDocuments.organizationId, organizationId), eq(schema.sourceDocuments.provider, provider)));
  return {
    connected: connection.status === "connected", status: connection.status, workspaceName: connection.externalWorkspaceName,
    lastSyncAt: connection.lastSyncAt?.toISOString() ?? null, lastSyncStatus: connection.lastSyncStatus, lastSyncError: connection.lastSyncError,
    conversations: counts?.conversations ?? 0, feedbackItems: counts?.feedbackItems ?? 0,
  };
}

export async function disconnectIntercom(organizationId: string) {
  await getDatabase().update(schema.integrationConnections).set({
    status: "disconnected", encryptedAccessToken: null, accessTokenIv: null, accessTokenTag: null, updatedAt: new Date(),
  }).where(and(eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider)));
  return { disconnected: true };
}

const partSchema = z.object({ part_type: z.string().optional(), body: z.string().nullable().optional(), author: z.object({ type: z.string(), name: z.string().nullable().optional() }).optional() });
const conversationSchema = z.object({
  id: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
  title: z.string().nullable().optional(),
  source: z.object({ body: z.string().nullable().optional(), author: z.object({ type: z.string(), name: z.string().nullable().optional() }).optional() }).optional(),
  contacts: z.object({ contacts: z.array(z.object({ id: z.string() })) }).optional(),
  conversation_parts: z.object({ conversation_parts: z.array(partSchema) }).optional(),
});

function plain(value: string | null | undefined) {
  return (value ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

export type IntercomConversationDocument = {
  externalId: string;
  title: string;
  url: string;
  transcript: string;
  customerName: string;
  company: string;
  occurredAt: string;
  arr: string | null;
  plan: string | null;
};

// Pulls closed conversations updated since the last successful sync, with customer and company details.
export async function fetchIntercomConversations(connectionId: string, organizationId: string) {
  const db = getDatabase();
  const [connection] = await db.select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.id, connectionId), eq(schema.integrationConnections.organizationId, organizationId), eq(schema.integrationConnections.provider, provider),
  )).limit(1);
  if (!connection || connection.status !== "connected" || !connection.encryptedAccessToken || !connection.accessTokenIv || !connection.accessTokenTag) {
    throw new Error("Reconnect Intercom before syncing");
  }
  const accessToken = decryptIntegrationSecret({ encrypted: connection.encryptedAccessToken, iv: connection.accessTokenIv, tag: connection.accessTokenTag });
  const startedAt = new Date();
  await db.update(schema.integrationConnections).set({ lastSyncStatus: "syncing", lastSyncError: null, updatedAt: startedAt }).where(eq(schema.integrationConnections.id, connection.id));
  const syncedThrough = typeof connection.metadata.syncedThrough === "number" ? connection.metadata.syncedThrough : Math.floor((Date.now() - 30 * 86_400_000) / 1000);
  const cursor = typeof connection.metadata.cursor === "string" ? connection.metadata.cursor : undefined;
  try {
    const search = await intercom<{ conversations: Array<{ id: string; updated_at: number }>; pages?: { next?: { starting_after?: string } } }>(accessToken, "/conversations/search", {
      method: "POST",
      body: {
        query: { operator: "AND", value: [{ field: "state", operator: "=", value: "closed" }, { field: "updated_at", operator: ">", value: syncedThrough - 300 }] },
        pagination: { per_page: maxConversationsPerSync, ...(cursor ? { starting_after: cursor } : {}) },
      },
    });
    const contactCache = new Map<string, { name: string; companyId: string | null }>();
    const companyCache = new Map<string, { name: string; monthlySpend: number | null; plan: string | null }>();
    const documents: IntercomConversationDocument[] = [];
    for (const summary of search.conversations ?? []) {
      const conversation = conversationSchema.parse(await intercom(accessToken, `/conversations/${summary.id}?display_as=plaintext`));
      const messages = [
        { author: conversation.source?.author, body: conversation.source?.body },
        ...(conversation.conversation_parts?.conversation_parts ?? []).filter((part) => part.part_type === "comment" || part.part_type === "open" || part.part_type === "close").map((part) => ({ author: part.author, body: part.body })),
      ].map((message) => ({ role: ["user", "lead", "contact"].includes(message.author?.type ?? "") ? "Customer" : "Team", text: plain(message.body) }))
        .filter((message) => message.text);
      if (!messages.some((message) => message.role === "Customer")) continue;
      const contactId = conversation.contacts?.contacts[0]?.id;
      let contact = contactId ? contactCache.get(contactId) : undefined;
      if (contactId && !contact) {
        const raw = await intercom<{ name?: string | null; email?: string | null; companies?: { data?: Array<{ id: string }> } }>(accessToken, `/contacts/${contactId}`);
        contact = { name: raw.name || raw.email || "Intercom customer", companyId: raw.companies?.data?.[0]?.id ?? null };
        contactCache.set(contactId, contact);
      }
      let company = contact?.companyId ? companyCache.get(contact.companyId) : undefined;
      if (contact?.companyId && !company) {
        const raw = await intercom<{ name?: string | null; monthly_spend?: number | null; plan?: { name?: string | null } | null }>(accessToken, `/companies/${contact.companyId}`);
        company = { name: raw.name || "Unknown account", monthlySpend: raw.monthly_spend ?? null, plan: raw.plan?.name ?? null };
        companyCache.set(contact.companyId, company);
      }
      documents.push({
        externalId: conversation.id,
        title: conversation.title || messages.find((message) => message.role === "Customer")!.text.slice(0, 80),
        url: `https://app.intercom.com/a/inbox/${connection.externalWorkspaceId}/inbox/conversation/${conversation.id}`,
        transcript: messages.map((message) => `${message.role}: ${message.text}`).join("\n"),
        customerName: contact?.name ?? "Intercom customer",
        company: company?.name ?? contact?.name ?? "Unknown account",
        occurredAt: new Date(conversation.created_at * 1000).toISOString(),
        arr: company?.monthlySpend ? String(company.monthlySpend * 12) : null,
        plan: company?.plan ?? null,
      });
    }
    const nextCursor = search.pages?.next?.starting_after ?? null;
    return { connectionId: connection.id, connectedByUserId: connection.connectedByUserId, startedAt: startedAt.toISOString(), nextCursor, documents };
  } catch (error) {
    const reauth = error instanceof IntercomRequestError && [401, 403].includes(error.status);
    await db.update(schema.integrationConnections).set({
      status: reauth ? "reauth_required" : connection.status, lastSyncStatus: "failed",
      lastSyncError: reauth ? "Intercom access was revoked. Reconnect Intercom." : "Intercom sync failed. Try Sync now.", updatedAt: new Date(),
    }).where(eq(schema.integrationConnections.id, connection.id));
    throw error;
  }
}

export async function finishIntercomSync(input: { connectionId: string; organizationId: string; startedAt: string; nextCursor: string | null; imported: number }) {
  const metadata = input.nextCursor
    ? { cursor: input.nextCursor }
    : { cursor: null, syncedThrough: Math.floor(new Date(input.startedAt).getTime() / 1000) };
  await getDatabase().update(schema.integrationConnections).set({
    lastSyncStatus: input.nextCursor ? "syncing" : "completed", lastSyncError: null, lastSyncAt: input.nextCursor ? undefined : new Date(),
    metadata: sql`${schema.integrationConnections.metadata} || ${JSON.stringify({ ...metadata, lastImported: input.imported })}::jsonb`,
    updatedAt: new Date(),
  }).where(and(eq(schema.integrationConnections.id, input.connectionId), eq(schema.integrationConnections.organizationId, input.organizationId)));
}

export function verifyIntercomWebhook(input: { rawBody: string; signature: string | null }) {
  const { INTERCOM_CLIENT_SECRET } = getIntercomOauthEnv();
  const supplied = input.signature?.replace(/^sha1=/, "") ?? "";
  if (!/^[0-9a-f]+$/i.test(supplied)) return false;
  const expected = createHmac("sha1", INTERCOM_CLIENT_SECRET).update(input.rawBody).digest("hex");
  const left = Buffer.from(supplied, "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function connectedIntercomOrganizations() {
  const rows = await getDatabase().select({ organizationId: schema.integrationConnections.organizationId }).from(schema.integrationConnections)
    .where(and(eq(schema.integrationConnections.provider, provider), eq(schema.integrationConnections.status, "connected")));
  return rows.map((row) => row.organizationId);
}

// One Intercom workspace can feed several Happy Morse workspaces, so every connected one is returned
// and a conversation reaches all of them.
export async function intercomConnectionsForApp(appId: string) {
  return getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.provider, provider), eq(schema.integrationConnections.externalWorkspaceId, appId), eq(schema.integrationConnections.status, "connected"),
  ));
}

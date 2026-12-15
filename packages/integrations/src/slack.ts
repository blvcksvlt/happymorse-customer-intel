import { createHmac, timingSafeEqual } from "node:crypto";
import { getSlackOauthEnv } from "@happymorse/config";
import { getDatabase, schema } from "@happymorse/database";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  IntegrationRequestError,
  claimOauthState,
  connectionSummary,
  createOauthState,
  getConnection,
  markReauthorizationRequired,
  requireConnection,
  saveConnection,
  storedToken,
  updateConnection,
  type Connection,
} from "./oauth";

// Slack does two jobs: messages in the channels a team picks (e.g. #customer-feedback) become customer
// feedback, and a weekly digest of decisions is posted to a channel so PMs see what needs them.

const provider = "slack" as const;
const botScopes = ["channels:read", "channels:history", "channels:join", "groups:read", "groups:history", "chat:write", "users:read"];
const firstSyncDays = 7;

type SlackMetadata = {
  botUserId?: string;
  feedbackChannelIds?: string[];
  digestChannelId?: string | null;
  cursors?: Record<string, string>;
};

async function slack<T extends { ok: boolean; error?: string }>(connection: Connection | { token: string }, method: string, params: Record<string, unknown> = {}, post = false): Promise<T> {
  const token = "token" in connection ? connection.token : storedToken(connection, "access");
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
  const response = await fetch(post ? `https://slack.com/api/${method}` : `https://slack.com/api/${method}?${query}`, {
    method: post ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(post ? { "content-type": "application/json; charset=utf-8" } : {}) },
    body: post ? JSON.stringify(params) : undefined,
    cache: "no-store",
  });
  if (response.status === 429) throw new IntegrationRequestError(provider, 429, "Slack is rate limiting requests. Try again shortly.");
  const payload = await response.json() as T;
  if (!payload.ok) {
    const revoked = ["invalid_auth", "token_revoked", "account_inactive", "not_authed"].includes(payload.error ?? "");
    if (revoked && !("token" in connection)) await markReauthorizationRequired(connection, "Slack access was revoked. Reconnect Slack.");
    throw new IntegrationRequestError(provider, revoked ? 401 : 400, `Slack: ${payload.error ?? "request failed"}`);
  }
  return payload;
}

export async function createSlackAuthorization(input: { organizationId: string; userId: string }) {
  const env = getSlackOauthEnv();
  const state = await createOauthState({ provider, ...input });
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", env.SLACK_CLIENT_ID);
  url.searchParams.set("scope", botScopes.join(","));
  url.searchParams.set("redirect_uri", env.SLACK_REDIRECT_URI);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function completeSlackAuthorization(input: { code: string; state: string; organizationId: string; userId: string }) {
  await claimOauthState({ provider, ...input });
  const env = getSlackOauthEnv();
  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.SLACK_CLIENT_ID, client_secret: env.SLACK_CLIENT_SECRET, code: input.code, redirect_uri: env.SLACK_REDIRECT_URI }),
    cache: "no-store",
  });
  const payload = z.object({
    ok: z.boolean(), error: z.string().optional(), access_token: z.string().optional(), scope: z.string().optional(), bot_user_id: z.string().optional(),
    team: z.object({ id: z.string(), name: z.string() }).optional(),
  }).parse(await response.json());
  if (!payload.ok || !payload.access_token || !payload.team) throw new Error(`Slack did not complete the connection${payload.error ? ` (${payload.error})` : ""}`);
  const connection = await saveConnection({
    provider, organizationId: input.organizationId, userId: input.userId, workspaceId: payload.team.id, workspaceName: payload.team.name,
    accessToken: payload.access_token, scopes: payload.scope?.split(",") ?? botScopes,
    metadata: { botUserId: payload.bot_user_id, feedbackChannelIds: [], digestChannelId: null, cursors: {} } satisfies SlackMetadata,
  });
  return { connectionId: connection.id, workspaceName: payload.team.name };
}

export async function getSlackConnectionSummary(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  const metadata = (connection?.metadata ?? {}) as SlackMetadata;
  return { ...connectionSummary(connection), feedbackChannelIds: metadata.feedbackChannelIds ?? [], digestChannelId: metadata.digestChannelId ?? null };
}

export async function getSlackChannels(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  if (!connection || connection.status !== "connected") return { connected: false as const, channels: [] };
  const channels: Array<{ id: string; name: string; isPrivate: boolean; isMember: boolean }> = [];
  let cursor: string | undefined;
  do {
    const page = await slack<{ ok: boolean; channels: Array<{ id: string; name: string; is_private: boolean; is_member: boolean }>; response_metadata?: { next_cursor?: string } }>(
      connection, "conversations.list", { types: "public_channel,private_channel", exclude_archived: "true", limit: 200, cursor },
    );
    channels.push(...page.channels.map((channel) => ({ id: channel.id, name: channel.name, isPrivate: channel.is_private, isMember: channel.is_member })));
    cursor = page.response_metadata?.next_cursor || undefined;
  } while (cursor && channels.length < 1_000);
  return { connected: true as const, channels: channels.sort((left, right) => left.name.localeCompare(right.name)) };
}

// Saves which channels are feedback sources and where the digest goes. Happy Morse joins public feedback
// channels itself; private channels need /invite @Happy Morse.
export async function configureSlack(organizationId: string, input: { feedbackChannelIds: string[]; digestChannelId: string | null }) {
  const connection = await requireConnection(organizationId, provider, "Slack");
  const { channels } = await getSlackChannels(organizationId);
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  const needsInvite: string[] = [];
  for (const channelId of new Set([...input.feedbackChannelIds, ...(input.digestChannelId ? [input.digestChannelId] : [])])) {
    const channel = byId.get(channelId);
    if (!channel) throw new Error("Choose channels from the connected Slack workspace");
    if (channel.isMember) continue;
    if (channel.isPrivate) { needsInvite.push(`#${channel.name}`); continue; }
    await slack(connection, "conversations.join", { channel: channelId }, true).catch(() => needsInvite.push(`#${channel.name}`));
  }
  await updateConnection(connection.id, { metadata: { ...connection.metadata, feedbackChannelIds: input.feedbackChannelIds, digestChannelId: input.digestChannelId } });
  return { saved: true, needsInvite };
}

export type SlackFeedbackDocument = {
  externalId: string;
  title: string;
  url: string;
  transcript: string;
  customerName: string;
  company: string;
  occurredAt: string;
};

const messageSchema = z.object({
  ts: z.string(), text: z.string().optional(), user: z.string().optional(), subtype: z.string().optional(), bot_id: z.string().optional(),
  reply_count: z.number().optional(), thread_ts: z.string().optional(),
});

// Reads new top-level messages (with their threads) from the feedback channels since the last sync.
export async function fetchSlackFeedback(organizationId: string) {
  const connection = await requireConnection(organizationId, provider, "Slack");
  const metadata = connection.metadata as SlackMetadata;
  const channelIds = metadata.feedbackChannelIds ?? [];
  const cursors = { ...(metadata.cursors ?? {}) };
  const names = new Map<string, string>();
  const userName = async (userId: string | undefined) => {
    if (!userId) return "Slack user";
    if (!names.has(userId)) {
      const info = await slack<{ ok: boolean; user?: { real_name?: string; name?: string; profile?: { real_name?: string } } }>(connection, "users.info", { user: userId }).catch(() => null);
      names.set(userId, info?.user?.profile?.real_name || info?.user?.real_name || info?.user?.name || "Slack user");
    }
    return names.get(userId)!;
  };
  const channelNames = new Map((await getSlackChannels(organizationId)).channels.map((channel) => [channel.id, channel.name]));
  const documents: SlackFeedbackDocument[] = [];
  await updateConnection(connection.id, { lastSyncStatus: "syncing", lastSyncError: null });
  try {
    for (const channelId of channelIds) {
      const oldest = cursors[channelId] ?? String(Math.floor(Date.now() / 1000) - firstSyncDays * 86_400);
      let cursor: string | undefined;
      let newest = oldest;
      do {
        const page = await slack<{ ok: boolean; messages: unknown[]; has_more?: boolean; response_metadata?: { next_cursor?: string } }>(connection, "conversations.history", { channel: channelId, oldest, limit: 200, cursor });
        for (const raw of page.messages) {
          const message = messageSchema.safeParse(raw);
          if (!message.success) continue;
          const value = message.data;
          if (Number(value.ts) > Number(newest)) newest = value.ts;
          if (value.subtype || value.bot_id || (value.thread_ts && value.thread_ts !== value.ts)) continue;
          const lines = [`${await userName(value.user)}: ${value.text ?? ""}`];
          if (value.reply_count) {
            const replies = await slack<{ ok: boolean; messages: unknown[] }>(connection, "conversations.replies", { channel: channelId, ts: value.ts, limit: 50 }).catch(() => ({ ok: true, messages: [] }));
            for (const reply of replies.messages.slice(1)) {
              const parsed = messageSchema.safeParse(reply);
              if (parsed.success && !parsed.data.bot_id && parsed.data.text) lines.push(`${await userName(parsed.data.user)}: ${parsed.data.text}`);
            }
          }
          const transcript = lines.join("\n").replace(/<@[A-Z0-9]+>/g, "@someone").trim();
          if (transcript.length < 30) continue;
          const channelName = channelNames.get(channelId) ?? channelId;
          documents.push({
            externalId: `${channelId}:${value.ts}`,
            title: `#${channelName}: ${(value.text ?? "").replace(/\s+/g, " ").slice(0, 70)}`,
            url: `https://slack.com/archives/${channelId}/p${value.ts.replace(".", "")}`,
            transcript,
            // Feedback channels are usually teammates relaying customers; extraction picks up the named customer.
            customerName: await userName(value.user),
            company: "Unknown account",
            occurredAt: new Date(Number(value.ts) * 1000).toISOString(),
          });
        }
        cursor = page.has_more ? page.response_metadata?.next_cursor || undefined : undefined;
      } while (cursor && documents.length < 300);
      cursors[channelId] = newest;
    }
    await updateConnection(connection.id, { lastSyncStatus: "completed", lastSyncAt: new Date(), metadata: { ...connection.metadata, cursors } });
    return { connectedByUserId: connection.connectedByUserId, documents };
  } catch (error) {
    await updateConnection(connection.id, { lastSyncStatus: "failed", lastSyncError: error instanceof Error ? error.message.slice(0, 500) : "Slack sync failed" });
    throw error;
  }
}

export async function postSlackMessage(organizationId: string, input: { channelId?: string; text: string; blocks?: unknown[] }) {
  const connection = await requireConnection(organizationId, provider, "Slack");
  const channel = input.channelId ?? (connection.metadata as SlackMetadata).digestChannelId;
  if (!channel) throw new Error("Choose a digest channel in Integrations → Slack first.");
  await slack(connection, "chat.postMessage", { channel, text: input.text, ...(input.blocks ? { blocks: input.blocks as unknown as string } : {}), unfurl_links: "false" }, true);
  return { posted: true, channel };
}

// Slack signs every event with the app's signing secret; requests older than five minutes are rejected.
export function verifySlackRequest(input: { rawBody: string; timestamp: string | null; signature: string | null }) {
  const { SLACK_SIGNING_SECRET } = getSlackOauthEnv();
  const timestamp = Number(input.timestamp);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300 || !input.signature?.startsWith("v0=")) return false;
  const expected = `v0=${createHmac("sha256", SLACK_SIGNING_SECRET).update(`v0:${input.timestamp}:${input.rawBody}`).digest("hex")}`;
  const left = Buffer.from(input.signature);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Slack sends one event per workspace, and more than one Happy Morse workspace can be connected to the
// same Slack workspace, so every connected one is returned and a message reaches all of them.
export async function slackConnectionsForTeam(teamId: string) {
  return getDatabase().select().from(schema.integrationConnections).where(and(
    eq(schema.integrationConnections.provider, provider), eq(schema.integrationConnections.externalWorkspaceId, teamId), eq(schema.integrationConnections.status, "connected"),
  ));
}

// A revoked Slack token belongs to the whole installation, so every workspace using it needs reconnecting.
export async function markSlackRevoked(teamId: string) {
  for (const connection of await slackConnectionsForTeam(teamId)) {
    await markReauthorizationRequired(connection, "Slack access was revoked. Reconnect Slack.");
  }
}

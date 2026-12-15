import { getNotionOauthEnv } from "@happymorse/config";
import type { DeliveryPlan } from "@happymorse/product-intelligence/contracts";
import { z } from "zod";
import { markdownToNotionBlocks } from "./markdown";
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
import { claimPublication, completePublication, failPublication } from "./publications";

// Notion is where many teams keep documents and interview notes. Approved problem briefs and PRDs are
// published as Notion pages, and interview notes can be imported as customer feedback.

const provider = "notion" as const;
const notionVersion = "2022-06-28";

async function notion<T>(connection: Connection, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`https://api.notion.com/v1${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${storedToken(connection, "access")}`, "Notion-Version": notionVersion, "content-type": "application/json", accept: "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401) await markReauthorizationRequired(connection, "Notion access was revoked. Reconnect Notion.");
    let detail = "";
    try { detail = (JSON.parse(text) as { message?: string }).message ?? ""; } catch { /* Non-JSON error body. */ }
    throw new IntegrationRequestError(provider, response.status, detail ? `Notion: ${detail}` : `Notion request failed (${response.status})`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export async function createNotionAuthorization(input: { organizationId: string; userId: string }) {
  const env = getNotionOauthEnv();
  const state = await createOauthState({ provider, ...input });
  const url = new URL("https://api.notion.com/v1/oauth/authorize");
  url.searchParams.set("client_id", env.NOTION_CLIENT_ID);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("owner", "user");
  url.searchParams.set("redirect_uri", env.NOTION_REDIRECT_URI);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function completeNotionAuthorization(input: { code: string; state: string; organizationId: string; userId: string }) {
  await claimOauthState({ provider, ...input });
  const env = getNotionOauthEnv();
  const response = await fetch("https://api.notion.com/v1/oauth/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`).toString("base64")}`,
      "content-type": "application/json", "Notion-Version": notionVersion,
    },
    body: JSON.stringify({ grant_type: "authorization_code", code: input.code, redirect_uri: env.NOTION_REDIRECT_URI }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Notion did not accept the token request");
  const tokens = z.object({
    access_token: z.string(), refresh_token: z.string().nullable().optional(), workspace_id: z.string(),
    workspace_name: z.string().nullable().optional(), bot_id: z.string().optional(),
  }).parse(await response.json());
  const connection = await saveConnection({
    provider, organizationId: input.organizationId, userId: input.userId, workspaceId: tokens.workspace_id,
    workspaceName: tokens.workspace_name ?? "Notion workspace", accessToken: tokens.access_token, refreshToken: tokens.refresh_token ?? null,
    metadata: { botId: tokens.bot_id ?? null },
  });
  return { connectionId: connection.id, workspaceName: connection.externalWorkspaceName };
}

function pageTitle(page: { properties?: Record<string, { type?: string; title?: Array<{ plain_text?: string }> }> }) {
  const titleProperty = Object.values(page.properties ?? {}).find((property) => property.type === "title");
  return titleProperty?.title?.map((part) => part.plain_text ?? "").join("").trim() || "Untitled";
}

// Pages the PM shared with Happy Morse in Notion's consent screen. Only these can be read or written.
export async function getNotionPages(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  if (!connection || connection.status !== "connected") return { connected: false as const, pages: [] };
  type NotionPage = { id: string; url: string; last_edited_time: string; properties?: Record<string, { type?: string; title?: Array<{ plain_text?: string }> }> };
  const pages: NotionPage[] = [];
  let cursor: string | undefined;
  // Notion returns at most 100 results per request; without paging, a workspace that shares more than
  // that would be missing pages from the picker.
  do {
    const result = await notion<{ results: NotionPage[]; has_more: boolean; next_cursor: string | null }>(connection, "/search", {
      method: "POST",
      body: {
        filter: { property: "object", value: "page" },
        sort: { direction: "descending", timestamp: "last_edited_time" },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      },
    });
    pages.push(...result.results);
    cursor = result.has_more && result.next_cursor ? result.next_cursor : undefined;
  } while (cursor && pages.length < 500);
  return { connected: true as const, pages: pages.map((page) => ({ id: page.id, title: pageTitle(page), url: page.url, lastEditedAt: page.last_edited_time })) };
}

export async function getNotionConnectionSummary(organizationId: string) {
  const connection = await getConnection(organizationId, provider);
  return { ...connectionSummary(connection), defaultPageId: (connection?.metadata.defaultPageId as string | undefined) ?? null };
}

export async function configureNotion(organizationId: string, input: { defaultPageId: string | null }) {
  const connection = await requireConnection(organizationId, provider, "Notion");
  await updateConnection(connection.id, { metadata: { ...connection.metadata, defaultPageId: input.defaultPageId } });
  return { saved: true };
}

// Publishes the approved document as a page. Sending again archives the previous page and publishes the
// current version, so the Notion copy never drifts from what was approved.
export async function publishDocumentToNotion(input: { organizationId: string; userId: string; plan: Pick<DeliveryPlan, "entityType" | "entityId" | "document">; pageId: string }) {
  const connection = await requireConnection(input.organizationId, provider, "Notion");
  const claim = await claimPublication({
    organizationId: input.organizationId, provider, entityType: input.plan.entityType, entityId: input.plan.entityId,
    itemKey: "page", title: input.plan.document.title, userId: input.userId, replace: true,
  });
  if (claim.state === "existing") return { provider, results: [{ itemKey: "page", title: input.plan.document.title, key: null, url: claim.url, created: false }], contextItemIds: [], failed: 0 };
  try {
    const blocks = markdownToNotionBlocks(input.plan.document.markdown);
    const page = await notion<{ id: string; url: string }>(connection, "/pages", {
      method: "POST",
      body: {
        parent: { page_id: input.pageId },
        properties: { title: { title: [{ type: "text", text: { content: input.plan.document.title.slice(0, 1_900) } }] } },
        children: blocks.slice(0, 100),
      },
    });
    for (let index = 100; index < blocks.length; index += 100) {
      await notion(connection, `/blocks/${page.id}/children`, { method: "PATCH", body: { children: blocks.slice(index, index + 100) } });
    }
    if (claim.previousExternalId && claim.previousExternalId !== page.id) {
      await notion(connection, `/pages/${claim.previousExternalId}`, { method: "PATCH", body: { archived: true } }).catch(() => undefined);
    }
    await completePublication(claim.id, { externalId: page.id, url: page.url, metadata: { parentPageId: input.pageId, blocks: blocks.length } });
    return { provider, results: [{ itemKey: "page", title: input.plan.document.title, key: null, url: page.url, created: true }], contextItemIds: [], failed: 0 };
  } catch (error) {
    await failPublication(claim.id, error);
    throw error;
  }
}

type NotionBlockRecord = { id: string; type: string; has_children?: boolean } & Record<string, unknown>;

function blockText(block: NotionBlockRecord) {
  const content = block[block.type] as { rich_text?: Array<{ plain_text?: string }>; checked?: boolean } | undefined;
  const text = content?.rich_text?.map((part) => part.plain_text ?? "").join("") ?? "";
  if (!text) return "";
  if (block.type.startsWith("heading")) return `\n${text}`;
  if (block.type === "bulleted_list_item" || block.type === "numbered_list_item") return `- ${text}`;
  if (block.type === "to_do") return `- [${content?.checked ? "x" : " "}] ${text}`;
  return text;
}

// Reads a page (and one level of nested blocks) as plain text, for importing interview notes as feedback.
export async function readNotionPage(organizationId: string, pageId: string) {
  const connection = await requireConnection(organizationId, provider, "Notion");
  const page = await notion<{ id: string; url: string; last_edited_time: string; properties?: Record<string, { type?: string; title?: Array<{ plain_text?: string }> }> }>(connection, `/pages/${pageId}`);
  const lines: string[] = [];
  const readChildren = async (blockId: string, depth: number) => {
    let cursor: string | undefined;
    do {
      const result = await notion<{ results: NotionBlockRecord[]; has_more: boolean; next_cursor: string | null }>(connection, `/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
      for (const block of result.results) {
        const text = blockText(block);
        if (text) lines.push(text);
        if (block.has_children && depth < 1 && lines.length < 2_000) await readChildren(block.id, depth + 1);
      }
      cursor = result.has_more && result.next_cursor ? result.next_cursor : undefined;
    } while (cursor && lines.length < 2_000);
  };
  await readChildren(pageId, 0);
  return { id: page.id, title: pageTitle(page), url: page.url, lastEditedAt: page.last_edited_time, text: lines.join("\n").trim() };
}

import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { consumeRateLimit } from "@happymorse/database/security";
import { withTenantDatabase } from "@happymorse/database";
import {
  getConnection,
  getJiraDestinations,
  getLinearDestinations,
  getNotionConnectionSummary,
  getNotionPages,
  listPublications,
  publishDocumentToNotion,
  publishPlanToJira,
  publishPlanToLinear,
} from "@happymorse/integrations";
import { assertDeliveryApproved, buildDeliveryPlan, deliveryPublishSchema } from "@happymorse/product-intelligence";
import { enqueueProductContext } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { z } from "zod";

export const maxDuration = 300;

const entitySchema = z.object({ entityType: z.enum(["opportunity", "artifact"]), entityId: z.string().uuid() });
const planSchema = entitySchema.extend({ action: z.literal("plan") });

function failure(error: unknown) {
  return apiFailure(error, "This could not be sent. Try again.");
}

// GET ?entityType&entityId → which tools are connected, and what was already sent for this item.
// GET ?provider=linear|jira|notion → where it can be sent (teams, projects, pages).
export async function GET(request: Request) {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const url = new URL(request.url);
    const provider = url.searchParams.get("provider");
    if (provider === "linear") return NextResponse.json(await getLinearDestinations(context.organizationId));
    if (provider === "jira") return NextResponse.json(await getJiraDestinations(context.organizationId));
    if (provider === "notion") {
      const [pages, summary] = await Promise.all([getNotionPages(context.organizationId), getNotionConnectionSummary(context.organizationId)]);
      return NextResponse.json({ ...pages, defaultPageId: summary.defaultPageId });
    }
    const entity = entitySchema.parse({ entityType: url.searchParams.get("entityType"), entityId: url.searchParams.get("entityId") });
    const [linear, jira, notion, publications] = await Promise.all([
      getConnection(context.organizationId, "linear"), getConnection(context.organizationId, "jira"), getConnection(context.organizationId, "notion"),
      listPublications({ organizationId: context.organizationId, ...entity }),
    ]);
    return NextResponse.json({
      connected: { linear: linear?.status === "connected", jira: jira?.status === "connected", notion: notion?.status === "connected" },
      publications: publications.map((item) => ({
        provider: item.provider, itemKey: item.itemKey, title: item.title, status: item.status, externalKey: item.externalKey, url: item.url, error: item.error,
        stateName: (item.metadata.state as { name?: string } | undefined)?.name ?? null, stateType: (item.metadata.state as { type?: string } | undefined)?.type ?? null,
        updatedAt: item.updatedAt.toISOString(),
      })),
    });
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) throw new Error("This request did not come from Happy Morse");
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => {
    const rate = await consumeRateLimit({
      scope: "delivery-mutation",
      identifier: `${context.orgId}:${context.userId}`,
      limit: 30,
      windowMs: 60 * 60_000,
    });
    if (!rate.allowed) return NextResponse.json({ error: "Too many delivery actions. Try again later." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
    const body = await request.json();
    if (body?.action === "plan") {
      const input = planSchema.parse(body);
      return NextResponse.json(await buildDeliveryPlan({ organizationId: context.orgId!, entityType: input.entityType, entityId: input.entityId }));
    }
    const input = deliveryPublishSchema.parse(body);
    // Approval is checked again on the server; the PM's reviewed plan is what gets sent.
    const { opportunityId } = await assertDeliveryApproved(context.orgId!, input.entityType, input.entityId);
    const plan = { entityType: input.entityType, entityId: input.entityId, opportunityId, ...input.plan };
    const actor = { organizationId: context.orgId!, userId: context.userId };
    const result = input.provider === "linear"
      ? await publishPlanToLinear({ ...actor, plan, teamId: input.destination.teamId ?? "", projectId: input.destination.projectId || null })
      : input.provider === "jira"
        ? await publishPlanToJira({ ...actor, plan, projectKey: input.destination.projectKey ?? "" })
        : await publishDocumentToNotion({ ...actor, plan, pageId: input.destination.pageId ?? "" });
    if (result.contextItemIds.length) {
      // New tickets become existing work linked to the problem; make them searchable for future feedback.
      await enqueueProductContext(result.contextItemIds.map((itemId) => ({ itemId, organizationId: context.orgId! }))).catch(() => undefined);
    }
    return NextResponse.json(result, { status: 201 });
    });
  } catch (error) { return failure(error); }
}

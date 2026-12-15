import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { configureNotion, disconnectConnection, getNotionConnectionSummary, getNotionPages, readNotionPage } from "@happymorse/integrations";
import { upsertSourceDocument } from "@happymorse/product-intelligence";
import { enqueueSourceDocument } from "@happymorse/workflows";
import { clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";

export const maxDuration = 60;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("disconnect") }),
  z.object({ action: z.literal("configure"), defaultPageId: z.string().min(1).nullable() }),
  z.object({
    action: z.literal("import-page"), pageId: z.string().min(1),
    customerName: z.string().trim().min(1).max(200), company: z.string().trim().min(1).max(200),
    arr: z.string().trim().max(50).optional(), segment: z.string().trim().max(100).optional(),
  }),
]);

function failure(error: unknown) {
  return apiFailure(error, "Notion could not complete this action. Try again.");
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const summary = await getNotionConnectionSummary(context.organizationId);
    const pages = summary.connected ? (await getNotionPages(context.organizationId).catch(() => ({ pages: [] }))).pages : [];
    return NextResponse.json({ ...summary, pages, canManage: context.organizationRole === "org:admin" });
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) throw new Error("This request did not come from Happy Morse");
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const input = actionSchema.parse(await request.json());
    if (input.action === "disconnect") {
      const admin = await requireOrganizationRole("org:admin");
      return NextResponse.json(await disconnectConnection(admin.orgId!, "notion"));
    }
    if (input.action === "configure") {
      const admin = await requireOrganizationRole("org:admin");
      return NextResponse.json(await configureNotion(admin.orgId!, input));
    }
    // Interview or call notes kept in Notion are split into customer feedback like any conversation.
    const page = await readNotionPage(context.organizationId, input.pageId);
    if (page.text.length < 20) throw new Error("That page has no readable text to import.");
    const user = await (await clerkClient()).users.getUser(context.userId);
    const stored = await upsertSourceDocument({
      organizationId: context.organizationId, provider: "notion", externalId: page.id, title: page.title, url: page.url,
      transcript: page.text.slice(0, 60_000), customerName: input.customerName, company: input.company, occurredAt: page.lastEditedAt,
      arr: input.arr || null, segment: input.segment || null, actor: { userId: context.userId, name: user.fullName || "Notion import" },
    });
    if (stored.changed) await enqueueSourceDocument({ documentId: stored.documentId, organizationId: context.organizationId });
    return NextResponse.json({ ...stored, title: page.title }, { status: 202 });
    });
  } catch (error) { return failure(error); }
}

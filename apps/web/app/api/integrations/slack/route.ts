import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { configureSlack, disconnectConnection, getSlackChannels, getSlackConnectionSummary } from "@happymorse/integrations";
import { enqueueSlackDigest, enqueueSlackSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync") }),
  z.object({ action: z.literal("send-digest") }),
  z.object({ action: z.literal("disconnect") }),
  z.object({ action: z.literal("configure"), feedbackChannelIds: z.array(z.string().min(1)).max(20), digestChannelId: z.string().min(1).nullable() }),
]);

function failure(error: unknown) {
  return apiFailure(error, "Slack could not complete this action. Try again.");
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const summary = await getSlackConnectionSummary(context.organizationId);
    const channels = summary.connected ? (await getSlackChannels(context.organizationId).catch(() => ({ channels: [] }))).channels : [];
    return NextResponse.json({ ...summary, channels, canManage: context.organizationRole === "org:admin" });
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
      return NextResponse.json(await disconnectConnection(admin.orgId!, "slack"));
    }
    if (input.action === "configure") {
      const admin = await requireOrganizationRole("org:admin");
      const result = await configureSlack(admin.orgId!, input);
      if (input.feedbackChannelIds.length) await enqueueSlackSync(admin.orgId!).catch(() => undefined);
      return NextResponse.json(result);
    }
    if (input.action === "send-digest") {
      const admin = await requireOrganizationRole("org:admin");
      await enqueueSlackDigest(admin.orgId!);
      return NextResponse.json({ queued: true }, { status: 202 });
    }
    await enqueueSlackSync(context.organizationId);
    return NextResponse.json({ queued: true }, { status: 202 });
    });
  } catch (error) { return failure(error); }
}

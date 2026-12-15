import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { configureJira, disconnectConnection, getJiraConnectionSummary, getJiraDestinations } from "@happymorse/integrations";
import { enqueueJiraSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync") }),
  z.object({ action: z.literal("disconnect") }),
  z.object({ action: z.literal("configure"), syncProjectKeys: z.array(z.string().min(1).max(50)).max(100) }),
]);

function failure(error: unknown) {
  return apiFailure(error, "Jira could not complete this action. Try again.");
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const summary = await getJiraConnectionSummary(context.organizationId);
    const projects = summary.connected ? (await getJiraDestinations(context.organizationId).catch(() => ({ projects: summary.projects }))).projects : [];
    return NextResponse.json({ ...summary, projects, canManage: context.organizationRole === "org:admin" });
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
      return NextResponse.json(await disconnectConnection(admin.orgId!, "jira"));
    }
    if (input.action === "configure") {
      const admin = await requireOrganizationRole("org:admin");
      const result = await configureJira(admin.orgId!, input);
      await enqueueJiraSync(admin.orgId!).catch(() => undefined);
      return NextResponse.json(result);
    }
    await enqueueJiraSync(context.organizationId);
    return NextResponse.json({ queued: true }, { status: 202 });
    });
  } catch (error) { return failure(error); }
}

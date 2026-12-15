import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { disconnectIntercom, getIntercomConnectionSummary } from "@happymorse/integrations";
import { enqueueIntercomSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.object({ action: z.enum(["sync", "disconnect"]) });

function failure(error: unknown) {
  return apiFailure(error, "Intercom could not complete this action. Try again.");
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => NextResponse.json({ ...await getIntercomConnectionSummary(context.organizationId), canManage: context.organizationRole === "org:admin" }));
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
      return NextResponse.json(await disconnectIntercom(admin.orgId!));
    }
    await enqueueIntercomSync(context.organizationId);
    return NextResponse.json({ queued: true }, { status: 202 });
    });
  } catch (error) { return failure(error); }
}

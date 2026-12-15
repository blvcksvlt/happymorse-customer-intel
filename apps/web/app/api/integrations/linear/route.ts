import { isSameOrigin } from "@/lib/integration-redirects";
import { apiFailure } from "@/lib/api-errors";
import { getOrganizationContext, requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { disconnectLinear, failLinearSyncDispatch, getLinearConnectionSummary, requestLinearSync } from "@happymorse/integrations";
import { enqueueLinearSync } from "@happymorse/workflows";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.object({ action: z.enum(["sync", "disconnect"]) });

function failure(error: unknown) {
  return apiFailure(error, "Linear could not complete this action. Try again.");
}

function requireSameOrigin(request: Request) {
  if (!isSameOrigin(request)) throw new Error("This request did not come from Happy Morse");
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => NextResponse.json({ ...await getLinearConnectionSummary(context.organizationId), canManage: context.organizationRole === "org:admin" }));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => {
    const input = actionSchema.parse(await request.json());
    if (input.action === "disconnect") {
      const admin = await requireOrganizationRole("org:admin");
      return NextResponse.json(await disconnectLinear(admin.orgId!));
    }
    const sync = await requestLinearSync(context.organizationId);
    if (!sync.alreadyQueued) {
      try { await enqueueLinearSync({ connectionId: sync.connectionId, organizationId: sync.organizationId, source: "manual" }); }
      catch (error) { await failLinearSyncDispatch(sync.connectionId, sync.organizationId, error); throw error; }
    }
    return NextResponse.json({ queued: true, alreadyQueued: sync.alreadyQueued }, { status: 202 });
    });
  } catch (error) { return failure(error); }
}

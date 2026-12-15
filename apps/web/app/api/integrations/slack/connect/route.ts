import { connectionFailure } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { createSlackAuthorization } from "@happymorse/integrations";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => NextResponse.redirect(await createSlackAuthorization({ organizationId: context.orgId!, userId: context.userId! })));
  } catch (error) {
    return connectionFailure(request, "slack", error);
  }
}

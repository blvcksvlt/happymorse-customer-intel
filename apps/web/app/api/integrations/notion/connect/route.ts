import { connectionFailure } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { createNotionAuthorization } from "@happymorse/integrations";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => NextResponse.redirect(await createNotionAuthorization({ organizationId: context.orgId!, userId: context.userId! })));
  } catch (error) {
    return connectionFailure(request, "notion", error);
  }
}

import { connectionFailure } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { createLinearAuthorization } from "@happymorse/integrations";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const context = await requireOrganizationRole("org:admin");
    const destination = await withTenantDatabase(context.orgId!, () => createLinearAuthorization({ organizationId: context.orgId!, userId: context.userId! }));
    return NextResponse.redirect(destination);
  } catch (error) {
    return connectionFailure(request, "linear", error);
  }
}

import { connectionFailure, integrationsRedirect } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { completeSlackAuthorization } from "@happymorse/integrations";

function settings(request: Request, result: string) {
  return integrationsRedirect(request, "slack", result);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return settings(request, url.searchParams.get("error") ? "cancelled" : "invalid-callback");
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => {
    await completeSlackAuthorization({ code, state, organizationId: context.orgId!, userId: context.userId! });
    return settings(request, "connected");
    });
  } catch (error) {
    return connectionFailure(request, "slack", error);
  }
}

import { connectionFailure, integrationsRedirect } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { completeIntercomAuthorization } from "@happymorse/integrations";
import { enqueueIntercomSync } from "@happymorse/workflows";

export const maxDuration = 60;

function home(request: Request, result: string) {
  return integrationsRedirect(request, "intercom", result);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return home(request, url.searchParams.get("error") ? "cancelled" : "invalid-callback");
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => {
    await completeIntercomAuthorization({ code, state, organizationId: context.orgId!, userId: context.userId! });
    try { await enqueueIntercomSync(context.orgId!); } catch { /* The hourly sweep or Sync now will pick it up. */ }
    return home(request, "connected");
    });
  } catch (error) {
    return connectionFailure(request, "intercom", error);
  }
}

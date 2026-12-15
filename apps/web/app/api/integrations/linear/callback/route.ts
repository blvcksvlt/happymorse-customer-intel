import { connectionFailure, integrationsRedirect } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { completeLinearAuthorization, failLinearSyncDispatch } from "@happymorse/integrations";
import { enqueueLinearSync } from "@happymorse/workflows";

export const maxDuration = 60;

function home(request: Request, result: string) {
  return integrationsRedirect(request, "linear", result);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("error")) return home(request, "cancelled");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return home(request, "invalid-callback");
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => {
    const connection = await completeLinearAuthorization({ code, state, organizationId: context.orgId!, userId: context.userId! });
    try {
      await enqueueLinearSync({ connectionId: connection.connectionId, organizationId: context.orgId!, source: "oauth" });
    } catch (error) {
      await failLinearSyncDispatch(connection.connectionId, context.orgId!, error);
      throw error;
    }
    return home(request, "connected");
    });
  } catch (error) {
    return connectionFailure(request, "linear", error);
  }
}

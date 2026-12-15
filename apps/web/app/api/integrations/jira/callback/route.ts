import { connectionFailure, integrationsRedirect } from "@/lib/integration-redirects";
import { requireOrganizationRole } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { completeJiraAuthorization, registerJiraWebhooks } from "@happymorse/integrations";
import { enqueueJiraSync } from "@happymorse/workflows";

export const maxDuration = 60;

function settings(request: Request, result: string) {
  return integrationsRedirect(request, "jira", result);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return settings(request, url.searchParams.get("error") ? "cancelled" : "invalid-callback");
  try {
    const context = await requireOrganizationRole("org:admin");
    return withTenantDatabase(context.orgId!, async () => {
    await completeJiraAuthorization({ code, state, organizationId: context.orgId!, userId: context.userId! });
    try { await enqueueJiraSync(context.orgId!); } catch { /* The hourly sync or Sync now will pick it up. */ }
    // Live updates when the app has a public HTTPS address; otherwise the hourly sync covers it.
    await registerJiraWebhooks(context.orgId!).catch(() => undefined);
    return settings(request, "connected");
    });
  } catch (error) {
    return connectionFailure(request, "jira", error);
  }
}

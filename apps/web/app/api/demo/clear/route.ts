import { getOrganizationContext } from "@happymorse/authentication/server";
import { consumeRateLimit } from "@happymorse/database";
import { clearWorkspaceData } from "@happymorse/database/workspace-reset";
import { NextResponse } from "next/server";
import { apiFailure } from "@/lib/api-errors";
import { isSameOrigin } from "@/lib/integration-redirects";

// "Clear workspace" in the shared demo workspace: empties it so a judge can start fresh with their
// own data. Only the demo workspace (DEMO_ORGANIZATION_ID) can be cleared this way. No AI is called.
function isDemoWorkspace(organizationId: string) {
  const demo = process.env.DEMO_ORGANIZATION_ID?.trim();
  return Boolean(demo) && organizationId === demo;
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return NextResponse.json({ available: isDemoWorkspace(context.organizationId) });
  } catch (error) {
    return apiFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const context = await getOrganizationContext();
    if (!isDemoWorkspace(context.organizationId)) {
      return NextResponse.json({ error: "Only the demo workspace can be cleared." }, { status: 403 });
    }
    const rate = await consumeRateLimit({ scope: "demo-workspace-clear", identifier: context.organizationId, limit: 20, windowMs: 60 * 60_000 });
    if (!rate.allowed) {
      return NextResponse.json({ error: "The workspace was cleared many times in the last hour. Try again later." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
    }
    await clearWorkspaceData(context.organizationId);
    return NextResponse.json({ cleared: true });
  } catch (error) {
    return apiFailure(error, "The workspace could not be cleared. Try again.");
  }
}

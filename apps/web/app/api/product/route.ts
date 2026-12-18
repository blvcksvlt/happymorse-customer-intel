import { isSameOrigin } from "@/lib/integration-redirects";
import { productFailure, runProductAction } from "@/lib/product-actions";
import { clerkClient } from "@clerk/nextjs/server";
import { getOrganizationContext } from "@happymorse/authentication/server";
import { withTenantDatabase } from "@happymorse/database";
import { getWorkspaceSnapshot, workflowActionSchema } from "@happymorse/product-intelligence";
import { NextResponse } from "next/server";

export const maxDuration = 300;

async function actor() {
  const context = await getOrganizationContext();
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(context.userId);
  return {
    organizationId: context.organizationId,
    userId: context.userId,
    name: user.fullName || user.primaryEmailAddress?.emailAddress || "Product manager",
    role: context.organizationRole,
  };
}

export async function GET() {
  try {
    const context = await getOrganizationContext();
    return withTenantDatabase(context.organizationId, async () => NextResponse.json(await getWorkspaceSnapshot(context.organizationId)));
  } catch (error) {
    return productFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const currentActor = await actor();
    const action = workflowActionSchema.parse(await request.json());
    return await runProductAction(action, currentActor);
  } catch (error) {
    return productFailure(error);
  }
}

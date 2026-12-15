import { clerkClient } from "@clerk/nextjs/server";
import { getOrganizationContext } from "@happymorse/authentication/server";
import { acknowledgeDecisionChallenge, challengeActionSchema, runDecisionChallenge } from "@happymorse/challenge";
import { consumeRateLimit, withTenantDatabase } from "@happymorse/database";
import { NextResponse } from "next/server";
import { apiFailure } from "@/lib/api-errors";
import { isSameOrigin } from "@/lib/integration-redirects";

// Challenge before you decide: runs the evidence-health checks and the AI counter-case for a
// customer problem, and records the PM's acknowledgment that unlocks Commit.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const context = await getOrganizationContext();
    if (context.organizationRole !== "org:admin") {
      return NextResponse.json({ error: "Only a workspace admin can decide on customer problems." }, { status: 403 });
    }
    const user = await (await clerkClient()).users.getUser(context.userId);
    const actor = {
      organizationId: context.organizationId,
      userId: context.userId,
      name: user.fullName || user.primaryEmailAddress?.emailAddress || "Product manager",
    };
    const action = challengeActionSchema.parse(await request.json());
    return withTenantDatabase(actor.organizationId, async () => {
      if (action.action === "acknowledge") return NextResponse.json(await acknowledgeDecisionChallenge(action.challengeId, actor));
      // Each run may call a model, so it shares a small per-person budget.
      const rate = await consumeRateLimit({ scope: "decision-challenge-minute", identifier: `${actor.organizationId}:${actor.userId}`, limit: 10, windowMs: 60_000 });
      if (!rate.allowed) {
        return NextResponse.json({ error: "Too many challenges at once. Try again in a minute." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
      }
      return NextResponse.json(await runDecisionChallenge(action.opportunityId, actor));
    });
  } catch (error) {
    return apiFailure(error, "The challenge could not be prepared. Try again.");
  }
}

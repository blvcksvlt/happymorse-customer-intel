import { clerkClient } from "@clerk/nextjs/server";
import { consumeRateLimit, requestSource } from "@happymorse/database";
import { NextResponse } from "next/server";

// "Try the demo": signs a visitor into the shared, pre-seeded demo workspace with a one-time Clerk
// sign-in token, so judges can test the app without creating an account. Off unless DEMO_USER_ID is
// set. The workspace is loaded with synthetic data by scripts/demo-reset.ts, and judges can clear it
// from the sidebar (apps/web/app/api/demo/clear/route.ts).
export async function GET(request: Request) {
  const demoUserId = process.env.DEMO_USER_ID?.trim();
  const origin = new URL(request.url).origin;
  if (!demoUserId) return NextResponse.redirect(new URL("/sign-in", origin));
  const rate = await consumeRateLimit({ scope: "demo-sign-in", identifier: requestSource(request), limit: 10, windowMs: 60 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "Too many demo sign-ins from here. Try again later." }, { status: 429 });
  const token = await (await clerkClient()).signInTokens.createSignInToken({ userId: demoUserId, expiresInSeconds: 120 });
  const target = new URL("/sign-in", origin);
  target.searchParams.set("__clerk_ticket", token.token);
  return NextResponse.redirect(target);
}

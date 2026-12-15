import { isSameOrigin } from "@/lib/integration-redirects";
import { syncCurrentUser } from "@/lib/sync-current-user";
import { auth } from "@clerk/nextjs/server";
import { redeemInviteCode, submitInviteRequest } from "@happymorse/database/invite-access";
import { consumeRateLimit, requestSource } from "@happymorse/database/security";
import { NextResponse } from "next/server";
import { z } from "zod";

const websiteSchema = z.string().trim().min(1).max(300)
  .transform((value) => /^https?:\/\//i.test(value) ? value : `https://${value}`)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch { return false; }
  }, "Enter a valid company website");

const accessAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("redeem"),
    code: z.string().trim().min(8).max(9),
  }),
  z.object({
    action: z.literal("request"),
    email: z.string().trim().email().max(320),
    name: z.string().trim().min(1).max(160),
    companyName: z.string().trim().min(1).max(200),
    companyWebsite: websiteSchema,
    teamSize: z.enum(["1-10", "11-50", "51-200", "201-1000", "1000+"]),
  }),
]);

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const { userId } = await auth({ treatPendingAsSignedOut: false });
    if (!userId) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
    const input = accessAction.parse(await request.json().catch(() => null));
    await syncCurrentUser(userId);

    const source = requestSource(request);
    const windowMs = input.action === "redeem" ? 15 * 60_000 : 24 * 60 * 60_000;
    const [accountRate, sourceRate] = await Promise.all([
      consumeRateLimit({ scope: `${input.action}-account`, identifier: userId, limit: input.action === "redeem" ? 10 : 3, windowMs }),
      consumeRateLimit({ scope: `${input.action}-source`, identifier: source, limit: input.action === "redeem" ? 30 : 10, windowMs }),
    ]);
    if (!accountRate.allowed || !sourceRate.allowed) {
      return NextResponse.json(
        { error: input.action === "redeem" ? "Too many code attempts. Try again later." : "An invite request was already submitted recently." },
        { status: 429, headers: { "Retry-After": String(Math.max(accountRate.retryAfterSeconds, sourceRate.retryAfterSeconds)) } },
      );
    }

    if (input.action === "request") {
      await submitInviteRequest({ clerkUserId: userId, ...input });
      return NextResponse.json({ requested: true });
    }

    const enteredCode = input.code.trim().toUpperCase();
    const normalizedCode = /^HM[A-Z0-9]{6}$/.test(enteredCode) ? `HM-${enteredCode.slice(2)}` : enteredCode;
    if (!/^HM-[A-Z0-9]{6}$/.test(normalizedCode)) return NextResponse.json({ error: "Enter a valid Happy Morse invite code." }, { status: 400 });
    const result = await redeemInviteCode(userId, normalizedCode);
    if (!result.ok) {
      const message = result.reason === "used" ? "That invite code is no longer available."
        : result.reason === "invalid" ? "That invite code is not valid. Check it and try again."
        : "This account cannot redeem an invite code.";
      return NextResponse.json({ error: message }, { status: result.reason === "used" ? 409 : 400 });
    }
    const response = NextResponse.json({ granted: true, destination: "/session-tasks/choose-organization" });
    response.cookies.delete("hm_invite_code");
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Check every required field and try again." }, { status: 400 });
    console.error("Access request failed:", error);
    return NextResponse.json({ error: "Access request failed. Try again." }, { status: 500 });
  }
}

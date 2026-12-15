import { isSameOrigin } from "@/lib/integration-redirects";
import { submitWebsiteInviteRequest } from "@happymorse/database/invite-access";
import { consumeRateLimit, requestSource } from "@happymorse/database/security";
import { NextResponse } from "next/server";
import { z } from "zod";

// "Send me an invite code" on the landing page: no account needed. A hidden field ("website")
// catches bots; a filled one gets the same answer as a person, and nothing is saved.
const requestSchema = z.object({
  email: z.string().trim().email().max(320),
  website: z.string().max(300).optional().default(""),
});

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
    const input = requestSchema.parse(await request.json().catch(() => null));
    if (input.website) return NextResponse.json({ requested: true });

    const windowMs = 60 * 60_000;
    const [sourceRate, emailRate] = await Promise.all([
      consumeRateLimit({ scope: "website-invite-source", identifier: requestSource(request), limit: 5, windowMs }),
      consumeRateLimit({ scope: "website-invite-email", identifier: input.email.toLowerCase(), limit: 3, windowMs }),
    ]);
    if (!sourceRate.allowed || !emailRate.allowed) {
      return NextResponse.json(
        { error: "Too many requests from this network. Please try again in an hour." },
        { status: 429, headers: { "Retry-After": String(Math.max(sourceRate.retryAfterSeconds, emailRate.retryAfterSeconds)) } },
      );
    }

    await submitWebsiteInviteRequest(input.email);
    return NextResponse.json({ requested: true });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Enter a valid email address, for example name@company.com." }, { status: 400 });
    console.error("Website invite request failed:", error);
    return NextResponse.json({ error: "Your request could not be sent. Please try again." }, { status: 500 });
  }
}

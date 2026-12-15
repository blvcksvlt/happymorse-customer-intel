import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { recordSecurityAuditEvent, requestSource } from "@happymorse/database/security";
import { createInviteCode, listInviteCodes, listInviteRequests, setInviteCodeMaxUses, setInviteCodeStatus } from "@happymorse/database/invite-access";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create-code"), maxUses: z.number().int().min(1).max(100_000) }),
  z.object({ action: z.literal("set-status"), id: z.string().uuid(), status: z.enum(["unused", "used"]) }),
  z.object({ action: z.literal("set-max-uses"), id: z.string().uuid(), maxUses: z.number().int().min(1).max(100_000) }),
]);

async function authorized() {
  const store = await cookies();
  return validateOwnerSession(store.get(dieSessionCookie)?.value);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (process.env.DIE_PUBLIC_APP_URL) {
    try { return origin === new URL(process.env.DIE_PUBLIC_APP_URL).origin; } catch { return false; }
  }
  return process.env.NODE_ENV !== "production" && origin === new URL(request.url).origin;
}

async function snapshot(request: Request) {
  const [codes, requests] = await Promise.all([listInviteCodes(), listInviteRequests()]);
  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(request.url).origin;
  return { codes, requests, appOrigin };
}

export async function GET(request: Request) {
  if (!await authorized()) return NextResponse.json({ error: "Owner authentication required" }, { status: 401 });
  try { return NextResponse.json(await snapshot(request)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invite data could not be loaded" }, { status: 500 }); }
}

export async function POST(request: Request) {
  if (!await authorized()) return NextResponse.json({ error: "Owner authentication required" }, { status: 401 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  try {
    const input = actionSchema.parse(await request.json());
    if (input.action === "create-code") {
      await createInviteCode(input.maxUses);
    } else if (input.action === "set-status") {
      const result = await setInviteCodeStatus(input.id, input.status);
      if (!result.ok) {
        const message = result.reason === "not-found" ? "Invite code not found" : "This code has no remaining uses. Increase its usage limit before marking it unused.";
        return NextResponse.json({ error: message }, { status: result.reason === "not-found" ? 404 : 409 });
      }
    } else {
      const result = await setInviteCodeMaxUses(input.id, input.maxUses);
      if (!result.ok) {
        const message = result.reason === "not-found" ? "Invite code not found"
          : result.reason === "below-current-usage" ? "The usage limit cannot be lower than the number of completed redemptions."
            : "Enter a valid usage limit.";
        return NextResponse.json({ error: message }, { status: result.reason === "not-found" ? 404 : 409 });
      }
    }
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `invite.${input.action}`, targetType: "invite_code", targetId: "id" in input ? input.id : null, outcome: "success", source: requestSource(request), metadata: "maxUses" in input ? { maxUses: input.maxUses } : {} });
    return NextResponse.json(await snapshot(request));
  } catch (error) {
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "invite.mutation", outcome: "failure", source: requestSource(request), metadata: { error: error instanceof z.ZodError ? "invalid_input" : "operation_failed" } }).catch(() => undefined);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invite code action failed" }, { status: error instanceof z.ZodError ? 400 : 500 });
  }
}

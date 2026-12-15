import { destroyOwnerSession, dieSessionCookie } from "@happymorse/die/auth";
import { recordSecurityAuditEvent, requestSource } from "@happymorse/database/security";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const expectedOrigin = process.env.DIE_PUBLIC_APP_URL
    ? (() => { try { return new URL(process.env.DIE_PUBLIC_APP_URL).origin; } catch { return null; } })()
    : process.env.NODE_ENV !== "production" ? new URL(request.url).origin : null;
  if (!origin || !expectedOrigin || origin !== expectedOrigin) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const store = await cookies();
  await destroyOwnerSession(store.get(dieSessionCookie)?.value);
  await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "die.logout", outcome: "success", source: requestSource(request) });
  const response = NextResponse.redirect(new URL("/login", expectedOrigin), 303);
  response.cookies.set(dieSessionCookie, "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
  return response;
}

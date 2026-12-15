import { createOwnerSession, dieSessionCookie, verifyOwnerCredentials } from "@happymorse/die/auth";
import { consumeRateLimit, recordSecurityAuditEvent, requestSource, resetRateLimit } from "@happymorse/database/security";
import { NextResponse } from "next/server";

const attemptWindowMs = 15 * 60_000;
const maxAccountAttempts = 8;
const maxSourceAttempts = 20;

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const expectedOrigin = process.env.DIE_PUBLIC_APP_URL
    ? (() => { try { return new URL(process.env.DIE_PUBLIC_APP_URL).origin; } catch { return null; } })()
    : process.env.NODE_ENV !== "production" ? new URL(request.url).origin : null;
  if (!origin || !expectedOrigin || origin !== expectedOrigin) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const form = await request.formData();
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? "");
  const totpCode = String(form.get("totp") ?? "");
  const source = requestSource(request);
  const accountKey = username.trim().toLowerCase() || "unknown";
  const [sourceLimit, accountLimit] = await Promise.all([
    consumeRateLimit({ scope: "die-login-source", identifier: source, limit: maxSourceAttempts, windowMs: attemptWindowMs }),
    consumeRateLimit({ scope: "die-login-account", identifier: accountKey, limit: maxAccountAttempts, windowMs: attemptWindowMs }),
  ]);
  if (!sourceLimit.allowed || !accountLimit.allowed) {
    await recordSecurityAuditEvent({ actorType: "anonymous", actorId: "login", action: "die.login", outcome: "blocked", source, metadata: { reason: "rate_limit" } });
    const response = NextResponse.redirect(new URL("/login?error=locked", expectedOrigin), 303);
    response.headers.set("Retry-After", String(Math.max(sourceLimit.retryAfterSeconds, accountLimit.retryAfterSeconds)));
    return response;
  }
  if (!verifyOwnerCredentials(username, password, totpCode)) {
    await recordSecurityAuditEvent({ actorType: "anonymous", actorId: "login", action: "die.login", outcome: "failure", source, metadata: { reason: "invalid_credentials" } });
    return NextResponse.redirect(new URL("/login?error=invalid", expectedOrigin), 303);
  }
  await Promise.all([
    resetRateLimit("die-login-source", source),
    resetRateLimit("die-login-account", accountKey),
  ]);
  const session = await createOwnerSession();
  await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "die.login", outcome: "success", source });
  const response = NextResponse.redirect(new URL("/", expectedOrigin), 303);
  response.cookies.set(dieSessionCookie, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    expires: session.expiresAt,
  });
  return response;
}

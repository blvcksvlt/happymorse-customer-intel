import { NextResponse } from "next/server";

// OAuth callbacks run behind tunnels and proxies, where the request URL can say "localhost". Always send
// people back to the public app address, and say why a connection failed instead of hiding it.
function publicOrigin(request: Request) {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(request.url).origin;
}

export function integrationsRedirect(request: Request, provider: string, result: string) {
  return NextResponse.redirect(new URL(`/home?section=Integrations&${provider}=${result}`, publicOrigin(request)));
}

export function connectionFailure(request: Request, provider: string, error: unknown) {
  const message = error instanceof Error ? error.message : "";
  console.error(`[${provider}] connection failed:`, error);
  // Missing or malformed OAuth keys in the environment surface as a validation error from the env schema.
  const configuration = error instanceof Error && (error.name === "ZodError" || /_CLIENT_ID|_CLIENT_SECRET|_REDIRECT_URI|_SIGNING_SECRET/.test(message));
  const result = configuration ? "configuration-error"
    : message === "Authentication required" || message === "An active organization is required" ? "signed-out"
    : message === "Organization role required" ? "permission-denied"
      : /expired or was already used/i.test(message) ? "expired"
        : "connection-failed";
  return integrationsRedirect(request, provider, result);
}

// Requests that change data must come from Happy Morse itself. Behind a tunnel or proxy the server sees
// "localhost" while the browser is on the public address, so both are accepted.
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set<string>();
  if (process.env.NEXT_PUBLIC_APP_URL) {
    try { allowed.add(new URL(process.env.NEXT_PUBLIC_APP_URL).origin); } catch { /* Invalid value is ignored. */ }
  }
  if (process.env.NODE_ENV !== "production") allowed.add(new URL(request.url).origin);
  return allowed.has(origin);
}

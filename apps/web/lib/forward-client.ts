import { NextResponse, type NextRequest } from "next/server";

// The proxy that serves /api from the Rust API (HAPPYMORSE_API_URL) hides the browser's address, so
// it is resolved here, exactly as the web app's own routes did (`requestSource`), and sent along with
// a shared secret (HAPPYMORSE_PROXY_SECRET) so the API can trust it. Copies sent by the browser are
// always replaced or removed.
export const CLIENT_IP_HEADER = "x-happymorse-client-ip";
export const PROXY_SECRET_HEADER = "x-happymorse-proxy-secret";

function clientAddress(request: NextRequest) {
  const configured = process.env.REQUEST_IP_HEADER;
  const header = configured === "cf-connecting-ip" || configured === "fly-client-ip" || configured === "x-real-ip"
    ? request.headers.get(configured)?.trim()
    : configured === "x-forwarded-for"
      ? request.headers.get(configured)?.split(",").at(-1)?.trim()
      : process.env.NODE_ENV !== "production"
        ? request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
        : null;
  return header || "unavailable";
}

/** The request as it should reach the Rust API, or null when /api is not served by it. */
export function forwardToBackend(request: NextRequest) {
  if (!process.env.HAPPYMORSE_API_URL?.trim() || !request.nextUrl.pathname.startsWith("/api/")) return null;
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(PROXY_SECRET_HEADER);
  const secret = process.env.HAPPYMORSE_PROXY_SECRET?.trim();
  if (secret) {
    headers.set(CLIENT_IP_HEADER, clientAddress(request));
    headers.set(PROXY_SECRET_HEADER, secret);
  }
  return NextResponse.next({ request: { headers } });
}

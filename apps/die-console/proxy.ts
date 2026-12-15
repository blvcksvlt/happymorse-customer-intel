import type { NextRequest } from "next/server";
import { forwardToBackend } from "@/lib/forward-client";

// Only does anything when the Rust API serves /api (HAPPYMORSE_API_URL): it passes the owner's address on.
export function proxy(request: NextRequest) {
  return forwardToBackend(request) ?? undefined;
}

export const config = { matcher: ["/api/:path*"] };

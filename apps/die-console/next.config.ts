import type { NextConfig } from "next";
import path from "node:path";

// The Rust API (HAPPYMORSE_API_URL). When it is set, the console's /api routes are served by it under
// /v1/console. Unset, the console's own routes answer, as before.
const backendUrl = process.env.HAPPYMORSE_API_URL?.trim().replace(/\/+$/, "") || null;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    if (!backendUrl) return { beforeFiles: [], afterFiles: [], fallback: [] };
    return { beforeFiles: [{ source: "/api/:path*", destination: `${backendUrl}/v1/console/:path*` }], afterFiles: [], fallback: [] };
  },
  // The production image ships only the files the server traces, not the whole monorepo and its node_modules.
  // Vercel packages the build itself and fails on standalone output, so it is only used outside Vercel.
  output: process.env.VERCEL ? undefined : "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: [
    "@happymorse/ai",
    "@happymorse/config",
    "@happymorse/database",
    "@happymorse/design-system",
    "@happymorse/die",
  ],
  async headers() {
    const scriptPolicy = process.env.NODE_ENV === "production" ? "script-src 'self' 'unsafe-inline'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const csp = ["default-src 'self'", scriptPolicy, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", ...(process.env.NODE_ENV === "production" ? ["upgrade-insecure-requests"] : [])].join("; ");
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
};

export default nextConfig;

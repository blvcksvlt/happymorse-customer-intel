import type { NextConfig } from "next";
import path from "node:path";

// Next.js blocks dev-server scripts for any address other than localhost. Allow the public tunnel used for
// OAuth callbacks and webhooks (NEXT_PUBLIC_APP_URL) plus common tunnel domains.
const appHost = (() => {
  try { return process.env.NEXT_PUBLIC_APP_URL ? new URL(process.env.NEXT_PUBLIC_APP_URL).hostname : null; }
  catch { return null; }
})();
const clerkFrontendOrigin = appHost ? `https://clerk.${appHost}` : null;
const clerkOrigins = [
  "https://*.clerk.accounts.dev",
  "https://*.clerk.com",
  ...(clerkFrontendOrigin ? [clerkFrontendOrigin] : []),
].join(" ");
const clerkProtectionScriptOrigins = "https://challenges.cloudflare.com https://*.protect.clerk.com";
const clerkProtectionConnectOrigins = "https://*.protect.clerk.com:*";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingRoot: path.join(__dirname, "../.."),
  allowedDevOrigins: [...(appHost && appHost !== "localhost" ? [appHost] : []), "*.ngrok-free.dev", "*.ngrok-free.app", "*.ngrok.app"],
  transpilePackages: [
    "@happymorse/ai",
    "@happymorse/authentication",
    "@happymorse/challenge",
    "@happymorse/config",
    "@happymorse/database",
    "@happymorse/design-system",
    "@happymorse/die",
    "@happymorse/integrations",
    "@happymorse/landing-page",
    "@happymorse/product-intelligence",
    "@happymorse/workflows",
  ],
  async headers() {
    const scriptPolicy = process.env.NODE_ENV === "production"
      ? `script-src 'self' 'unsafe-inline' ${clerkOrigins} ${clerkProtectionScriptOrigins}`
      : `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${clerkOrigins} ${clerkProtectionScriptOrigins}`;
    const csp = (frameAncestors: string) => [
      "default-src 'self'",
      scriptPolicy,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      `font-src 'self' data: https://1.www.s81c.com ${clerkOrigins}`,
      "worker-src 'self' blob:",
      `connect-src 'self' ${clerkOrigins} ${clerkProtectionConnectOrigins} https://api.clerk.com https://api.inngest.com wss:`,
      `frame-src 'self' ${clerkOrigins} ${clerkProtectionScriptOrigins}`,
      `frame-ancestors ${frameAncestors}`,
      "object-src 'none'",
      "base-uri 'self'",
      `form-action 'self' ${clerkOrigins}`,
      ...(process.env.NODE_ENV === "production" ? ["upgrade-insecure-requests"] : []),
    ].join("; ");
    const securityHeaders = (frameAncestors: "'none'" | "'self'") => [
      { key: "Content-Security-Policy", value: csp(frameAncestors) },
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
      { key: "X-Frame-Options", value: frameAncestors === "'self'" ? "SAMEORIGIN" : "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    ];
    return [
      // Nothing may frame the app, except the landing page's product tour, which frames its own screens.
      { source: "/((?!landing-demo/).*)", headers: securityHeaders("'none'") },
      { source: "/landing-demo/:screen", headers: securityHeaders("'self'") },
    ];
  },
};

export default nextConfig;

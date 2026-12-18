import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

// Requests from the Happy Morse Forge app arrive through Forge Remote with a Forge Invocation Token
// (FIT): a JWT signed by Atlassian whose audience is our Forge app ID. Verifying it proves the call
// came from our app on a given Jira site; the site (cloudId) then selects the workspace. Clerk is not
// involved. https://developer.atlassian.com/platform/forge/remote/essentials/
const jwks = createRemoteJWKSet(new URL(process.env.FORGE_JWKS_URL?.trim() || "https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json"));

type ForgeClaims = JWTPayload & {
  app?: { id?: string; installationId?: string; installation?: { id?: string }; environment?: { type?: string; id?: string } };
  context?: { cloudId?: string; siteUrl?: string };
  principal?: string;
};

export type ForgeInvocation = {
  cloudId: string;
  installationId: string | null;
  environment: string | null;
  /** The Atlassian account that triggered the call; null for scheduled triggers and app events. */
  accountId: string | null;
};

export class ForgeAuthError extends Error {}

export async function verifyForgeInvocation(request: Request): Promise<ForgeInvocation> {
  const appId = process.env.FORGE_APP_ID?.trim();
  if (!appId) throw new ForgeAuthError("FORGE_APP_ID is not configured");
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new ForgeAuthError("Missing Forge invocation token");
  let claims: ForgeClaims;
  try {
    ({ payload: claims } = await jwtVerify<ForgeClaims>(token, jwks, { issuer: "forge/invocation-token", audience: appId }));
  } catch {
    throw new ForgeAuthError("Invalid Forge invocation token");
  }
  if (claims.app?.id && claims.app.id !== appId) throw new ForgeAuthError("Forge invocation token is for another app");
  const cloudId = claims.context?.cloudId;
  if (!cloudId || !/^[A-Za-z0-9-]{1,100}$/.test(cloudId)) throw new ForgeAuthError("The Forge invocation token names no Jira site");
  return {
    cloudId,
    installationId: claims.app?.installation?.id ?? claims.app?.installationId ?? null,
    environment: claims.app?.environment?.type ?? null,
    accountId: typeof claims.principal === "string" && claims.principal ? claims.principal : null,
  };
}

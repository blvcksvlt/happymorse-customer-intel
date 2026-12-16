import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

/**
 * `next dev` on this computer (localhost) skips the owner login: the console is only run locally to
 * set models and keys. A production build (`next start`, any deployment) always requires the login.
 */
async function localDevelopmentAccess() {
  if (process.env.NODE_ENV !== "development") return false;
  const host = (await headers()).get("host") ?? "";
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
}

export async function currentOwnerSession() {
  if (await localDevelopmentAccess()) return true;
  const store = await cookies();
  const token = store.get(dieSessionCookie)?.value;
  return validateOwnerSession(token);
}

export async function requireOwnerPage() {
  if (!await currentOwnerSession()) redirect("/login");
}

import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** The Rust API's address. When it is set, it checks the session and serves /api, and the console never reads the database. */
export function backendUrl() {
  const value = process.env.HAPPYMORSE_API_URL?.trim();
  return value ? value.replace(/\/+$/, "") : null;
}

export async function currentOwnerSession() {
  const store = await cookies();
  const token = store.get(dieSessionCookie)?.value;
  const api = backendUrl();
  if (!api) return validateOwnerSession(token);
  if (!token) return false;
  const response = await fetch(`${api}/v1/console/auth/session`, {
    headers: { cookie: `${dieSessionCookie}=${token}` },
    cache: "no-store",
  });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error(`Owner session check failed (${response.status})`);
  return true;
}

export async function requireOwnerPage() {
  if (!await currentOwnerSession()) redirect("/login");
}

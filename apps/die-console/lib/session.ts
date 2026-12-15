import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function currentOwnerSession() {
  const store = await cookies();
  const token = store.get(dieSessionCookie)?.value;
  return validateOwnerSession(token);
}

export async function requireOwnerPage() {
  if (!await currentOwnerSession()) redirect("/login");
}

import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import type { ActingUser } from "./backend";

// Who is using the app. Jira administrators get the rights a workspace admin has in the web app:
// deciding on problems, moving evidence and sending work to Jira. Cached briefly per person.

type Cached = ActingUser & { at: number };

export async function actingUser(accountId: string | undefined): Promise<ActingUser> {
  if (!accountId) return { name: "Happy Morse for Jira", admin: true };
  const key = `person:${accountId}`;
  const cached = await kvs.get<Cached>(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) return { name: cached.name, admin: cached.admin };
  type Me = { displayName?: string };
  type Permissions = { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  const [me, permissions] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/myself`, { headers: { accept: "application/json" } })
      .then(async (response): Promise<Me> => response.ok ? await response.json() as Me : {}),
    api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { accept: "application/json" } })
      .then(async (response): Promise<Permissions> => response.ok ? await response.json() as Permissions : {}),
  ]);
  const user: ActingUser = {
    name: me.displayName || "Jira user",
    admin: Boolean(permissions.permissions?.ADMINISTER?.havePermission),
  };
  await kvs.set(key, { ...user, at: Date.now() });
  return user;
}

import { auth } from "@clerk/nextjs/server";
import { getInviteRequestForUser, hasInviteAccess } from "@happymorse/database/invite-access";
import { hasCompletedOnboarding } from "@happymorse/database/onboarding";
import { syncCurrentUser } from "@/lib/sync-current-user";

export type AccountState = {
  hasAccess: boolean;
  /** Whether the active workspace finished onboarding; null without an active workspace. */
  onboardingCompleted: boolean | null;
  inviteRequest: { email: string; name: string | null; companyName: string | null; companyWebsite: string | null; teamSize: string | null } | null;
  /** Set when `sync` copied the user from Clerk. */
  primaryEmail: string | null;
};

/** The Rust API's address. When it is set the pages ask it, and the web app never reads the database. */
export function backendUrl() {
  const value = process.env.HAPPYMORSE_API_URL?.trim();
  return value ? value.replace(/\/+$/, "") : null;
}

/**
 * Where a signed-in user belongs: invite access, whether the active workspace finished onboarding and
 * their invite request. `sync` first copies the user from Clerk into the directory, as signing in does.
 */
export async function accountState(userId: string, orgId: string | null | undefined, options: { sync?: boolean } = {}): Promise<AccountState> {
  const api = backendUrl();
  if (api) {
    const token = await (await auth({ treatPendingAsSignedOut: false })).getToken();
    const response = await fetch(`${api}/v1/account${options.sync ? "?sync=1" : ""}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      cache: "no-store",
    });
    const body = await response.json().catch(() => null) as (AccountState & { error?: string }) | null;
    if (!response.ok || !body) throw new Error(body?.error ?? `Account state failed (${response.status})`);
    return body;
  }
  const primaryEmail = options.sync ? (await syncCurrentUser(userId)).primaryEmail : null;
  const hasAccess = await hasInviteAccess(userId);
  const onboardingCompleted = orgId ? await hasCompletedOnboarding(orgId) : null;
  const request = await getInviteRequestForUser(userId);
  return {
    hasAccess,
    onboardingCompleted,
    inviteRequest: request && { email: request.email, name: request.name, companyName: request.companyName, companyWebsite: request.companyWebsite, teamSize: request.teamSize },
    primaryEmail,
  };
}

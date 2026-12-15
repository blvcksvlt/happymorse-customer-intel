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

/**
 * Where a signed-in user belongs: invite access, whether the active workspace finished onboarding and
 * their invite request. `sync` first copies the user from Clerk into the directory, as signing in does.
 */
export async function accountState(userId: string, orgId: string | null | undefined, options: { sync?: boolean } = {}): Promise<AccountState> {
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

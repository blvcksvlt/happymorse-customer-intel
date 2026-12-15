import { auth, clerkClient } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import CreateWorkspace from "@/components/create-workspace";
import WorkspaceActivation from "@/components/workspace-activation";
import { firstWorkspace } from "@/lib/workspace-membership";
import { accountState } from "@/lib/account-state";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ workspace?: string }> }) {
  const { userId, orgId, sessionStatus } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) redirect("/sign-in");
  const state = await accountState(userId, orgId);
  if (!state.hasAccess) redirect("/access");
  if (sessionStatus === "pending") redirect("/session-tasks/choose-organization");
  const query = await searchParams;
  if (orgId) {
    if (state.onboardingCompleted) redirect("/home");
    const organization = await (await clerkClient()).organizations.getOrganization({ organizationId: orgId });
    return <CreateWorkspace existingOrganization={{ id: organization.id, name: organization.name }} />;
  }
  // Whether to ask for a name is decided here, on the server, from the memberships this user actually
  // has — never from a client-side list that may still be loading.
  const workspace = await firstWorkspace(userId);
  if (!workspace) return <CreateWorkspace />;
  return <WorkspaceActivation organizationId={workspace.id} workspaceName={workspace.name} alreadyTried={query.workspace === "opened"} />;
}

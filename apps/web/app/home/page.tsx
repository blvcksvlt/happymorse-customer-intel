import DashboardShell from "@/components/dashboard-shell";
import WorkspaceActivation from "@/components/workspace-activation";
import { resolveWorkspaceSection } from "@/lib/workspace-navigation";
import { firstWorkspace } from "@/lib/workspace-membership";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { accountState } from "@/lib/account-state";

type HomeSearchParams = { workspace?: string; section?: string };

export async function generateMetadata({ searchParams }: { searchParams: Promise<HomeSearchParams> }): Promise<Metadata> {
  const { section } = await searchParams;
  return { title: resolveWorkspaceSection(section) };
}

export default async function HomePage({ searchParams }: { searchParams: Promise<HomeSearchParams> }) {
  const { userId, orgId } = await auth();
  if (!userId) redirect("/sign-in");
  const state = await accountState(userId, orgId);
  if (!state.hasAccess) redirect("/access");
  if (orgId && !state.onboardingCompleted) redirect("/onboarding");
  if (!orgId) {
    // Signing in does not always carry the active workspace into the new session. Reopening the one this
    // user already belongs to keeps the workspace question on the sign-up path only.
    const workspace = await firstWorkspace(userId);
    if (!workspace) redirect("/onboarding");
    const { workspace: opened } = await searchParams;
    return <WorkspaceActivation organizationId={workspace.id} workspaceName={workspace.name} alreadyTried={opened === "opened"} />;
  }
  return <DashboardShell />;
}

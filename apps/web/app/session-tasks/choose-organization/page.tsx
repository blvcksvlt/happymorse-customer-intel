import OrganizationSessionTask from "@/components/organization-session-task";
import InviteAccessGate from "@/components/invite-access-gate";
import { accountState } from "@/lib/account-state";
import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function ChooseOrganizationTaskPage() {
  const { userId, orgId, sessionStatus } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) redirect("/sign-in");
  if (!(await accountState(userId, orgId, { sync: true })).hasAccess) {
    const storedCode = (await cookies()).get("hm_invite_code")?.value ?? "";
    return <InviteAccessGate initialCode={storedCode} />;
  }
  // An organization can appear in the auth object before Clerk has promoted
  // the session from pending to active. Redirecting on orgId alone creates a
  // loop: this page sends the user to onboarding while Clerk sends the still-
  // pending session straight back to this task.
  if (sessionStatus === "active" && orgId) redirect("/onboarding");
  return <OrganizationSessionTask />;
}

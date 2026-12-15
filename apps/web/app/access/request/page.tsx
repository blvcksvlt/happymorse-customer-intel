import InviteRequestForm from "@/components/invite-request-form";
import { accountState } from "@/lib/account-state";
import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export default async function RequestInvitePage() {
  const { userId, orgId } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) redirect("/sign-in");
  const state = await accountState(userId, orgId, { sync: true });
  if (state.hasAccess) redirect("/onboarding");
  const user = await currentUser();
  const primaryEmail = state.primaryEmail ?? "";
  const request = state.inviteRequest;
  const existingRequest = request && { email: request.email, name: request.name ?? "", companyName: request.companyName ?? "", companyWebsite: request.companyWebsite ?? "", teamSize: request.teamSize ?? "" };
  return <InviteRequestForm email={primaryEmail} name={user?.fullName ?? ""} existingRequest={existingRequest} />;
}

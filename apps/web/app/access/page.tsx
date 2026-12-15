import InviteAccessGate from "@/components/invite-access-gate";
import { accountState } from "@/lib/account-state";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export default async function AccessPage() {
  const { userId, orgId } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) redirect("/sign-in");
  if ((await accountState(userId, orgId, { sync: true })).hasAccess) redirect("/onboarding");
  return <InviteAccessGate />;
}

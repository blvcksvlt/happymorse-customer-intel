import Link from "next/link";
import { AuthSignIn } from "@/components/auth-sign-in";
import InviteAccessGate from "@/components/invite-access-gate";
import { accountState } from "@/lib/account-state";
import { auth } from "@clerk/nextjs/server";
import { ProductBrandMark } from "@happymorse/design-system";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function SignInPage({ params }: { params: Promise<{ "sign-in"?: string[] }> }) {
  const segments = (await params)["sign-in"] ?? [];
  if (segments[0] === "tasks") {
    const { userId, orgId } = await auth({ treatPendingAsSignedOut: false });
    if (!userId) redirect("/sign-in");
    if (!(await accountState(userId, orgId, { sync: true })).hasAccess) {
      const storedCode = (await cookies()).get("hm_invite_code")?.value ?? "";
      return <InviteAccessGate initialCode={storedCode} />;
    }
    redirect("/session-tasks/choose-organization");
  }

  return (
    <main className="auth-page">
      <Link href="/" className="auth-brand"><ProductBrandMark />Happy Morse</Link>
      <AuthSignIn />
    </main>
  );
}

"use client";

import dynamic from "next/dynamic";
import AuthLoadingState from "@/components/auth-loading-state";

const ClientOnlySignIn = dynamic(
  () => import("@clerk/nextjs").then(({ SignIn }) => SignIn),
  {
    ssr: false,
    loading: () => <AuthLoadingState title="Loading secure sign-in" />,
  },
);

export function AuthSignIn() {
  return <ClientOnlySignIn forceRedirectUrl="/home" signUpForceRedirectUrl="/access" />;
}

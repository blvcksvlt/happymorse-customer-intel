"use client";

import dynamic from "next/dynamic";
import AuthLoadingState from "@/components/auth-loading-state";

const ClientOnlySignUp = dynamic(
  () => import("@clerk/nextjs").then(({ SignUp }) => SignUp),
  {
    ssr: false,
    loading: () => <AuthLoadingState title="Loading secure sign-up" />,
  },
);

export default function AuthSignUp() {
  return <ClientOnlySignUp forceRedirectUrl="/access" />;
}

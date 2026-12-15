import Link from "next/link";
import AuthSignUp from "@/components/auth-sign-up";
import { ProductBrandMark } from "@happymorse/design-system";

export default function SignUpPage() {
  return (
    <main className="auth-page">
      <Link href="/" className="auth-brand"><ProductBrandMark />Happy Morse</Link>
      <AuthSignUp />
    </main>
  );
}

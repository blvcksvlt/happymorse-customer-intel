import { currentOwnerSession } from "@/lib/session";
import { ConsoleIcon, ProductBrandMark } from "@happymorse/design-system";
import { redirect } from "next/navigation";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentOwnerSession()) redirect("/");
  const query = await searchParams;
  return (
    <main className="die-login-shell">
      <section className="die-login-card">
        <div className="die-login-intro">
          <div className="die-login-brand" role="img" aria-label="Happy Morse"><ProductBrandMark /></div>
          <div className="die-login-message">
            <p className="die-login-kicker">Internal control plane</p>
            <h1>DIE <span>(Decision Intelligence Engine)</span></h1>
            <p>Configure the intelligence that turns customer evidence into clear, auditable product decisions.</p>
          </div>
          <div className="die-login-foot"><ConsoleIcon name="secure" />Restricted to authorized workspace owners</div>
        </div>
        <div className="die-login-form-panel">
          <p className="die-eyebrow">Secure owner access</p>
          <h2>Welcome back</h2>
          <p>Sign in to manage prompts, models, routing, policies, and execution history.</p>
          <form action="/api/auth/login" method="post">
            <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <label>Authenticator code<input name="totp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
            {query.error && <div className="die-form-error" role="alert">{query.error === "locked" ? "Too many failed attempts. Try again in 15 minutes." : "The username, password, or authenticator code is incorrect."}</div>}
            <button className="die-login-submit" type="submit">Sign in securely</button>
          </form>
        </div>
      </section>
    </main>
  );
}

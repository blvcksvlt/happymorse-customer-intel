"use client";

import { ProductBrandMark } from "@happymorse/design-system";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

const storedInviteCodeKey = "hm_invite_code";

function displayCode(value: string) {
  const normalized = value.trim().toUpperCase();
  return /^HM[A-Z0-9]{6}$/.test(normalized) ? `HM-${normalized.slice(2)}` : normalized;
}

export default function InviteAccessGate({ initialCode = "" }: { initialCode?: string }) {
  const [code, setCode] = useState(displayCode(initialCode));
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialCode) return;
    const stored = window.sessionStorage.getItem(storedInviteCodeKey);
    if (stored) setCode(displayCode(stored));
  }, [initialCode]);

  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true); setError("");
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "redeem", code }),
      });
      const result = await response.json() as { error?: string; destination?: string };
      if (!response.ok) throw new Error(result.error ?? "That invite code could not be used.");
      window.sessionStorage.removeItem(storedInviteCodeKey);
      window.location.replace(result.destination ?? "/session-tasks/choose-organization");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That invite code could not be used.");
      setSubmitting(false);
    }
  }

  return <main className="invite-access-page">
    <section className="invite-access-shell">
      <aside className="invite-access-brand"><div><ProductBrandMark /><span><b>Happy Morse</b><small>Turn user signals into features they love.</small></span></div><p>Private access for teams who want a calmer path from feedback to product decisions.</p></aside>
      <div className="invite-access-panel">
        <p className="invite-access-kicker">INVITE-ONLY ACCESS</p>
        <h1>Happy Morse is currently invite only.</h1>
        <p>If you have an invite code, enter it below.</p>
        <form onSubmit={redeem}>
          <label htmlFor="invite-code">Invite code</label>
          <input id="invite-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} onBlur={() => setCode(displayCode(code))} placeholder="HM-ABC123" autoComplete="one-time-code" maxLength={9} required />
          {error && <p className="invite-access-error" role="alert">{error}</p>}
          <button className="button" type="submit" disabled={submitting}>{submitting ? "Checking code…" : "Continue"}<span aria-hidden="true">→</span></button>
        </form>
        <div className="invite-access-divider"><span>or</span></div>
        <Link className="invite-access-request" href="/access/request">Request an invite</Link>
      </div>
    </section>
  </main>;
}

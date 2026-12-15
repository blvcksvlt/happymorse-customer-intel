"use client";

import { ProductBrandMark } from "@happymorse/design-system";
import Link from "next/link";
import { type FormEvent, useState } from "react";

type ExistingRequest = { email: string; name: string; companyName: string; companyWebsite: string; teamSize: string } | null;

export default function InviteRequestForm({ email: initialEmail, name: initialName, existingRequest }: { email: string; name: string; existingRequest: ExistingRequest }) {
  const [email, setEmail] = useState(existingRequest?.email ?? initialEmail);
  const [name, setName] = useState(existingRequest?.name ?? initialName);
  const [companyName, setCompanyName] = useState(existingRequest?.companyName ?? "");
  const [companyWebsite, setCompanyWebsite] = useState(existingRequest?.companyWebsite ?? "");
  const [teamSize, setTeamSize] = useState(existingRequest?.teamSize ?? "");
  const [submitted, setSubmitted] = useState(Boolean(existingRequest));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true); setError("");
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "request", email, name, companyName, companyWebsite, teamSize }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Your request could not be sent.");
      setSubmitted(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your request could not be sent.");
    } finally { setSubmitting(false); }
  }

  return <main className="invite-access-page">
    <section className="invite-access-shell">
      <aside className="invite-access-brand"><div><ProductBrandMark /><span><b>Happy Morse</b><small>Turn user signals into features they love.</small></span></div><p>Tell us a little about your team. Every request is reviewed by a person.</p></aside>
      <div className="invite-access-panel invite-request-panel">
        {submitted ? <div className="invite-request-success" role="status">
          <span aria-hidden="true">✓</span>
          <p className="invite-access-kicker">REQUEST RECEIVED</p>
          <h1>We’ll review your request.</h1>
          <p>We’ll get back to you within 24 hours. If you have any other questions, reach out to us at <a href="mailto:radio@happymorse.com">radio@happymorse.com</a>.</p>
          <Link className="invite-access-request" href="/">Go to home</Link>
        </div> : <>
          <Link className="invite-access-back" href="/access">← Back</Link>
          <p className="invite-access-kicker">REQUEST AN INVITE</p>
          <h1>Tell us about your team.</h1>
          <p>Make sure this email is correct. Your invite will be sent to this address.</p>
          <form onSubmit={submit} className="invite-request-form">
            <label htmlFor="request-email">Email address<input id="request-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label htmlFor="request-name">Name<input id="request-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></label>
            <label htmlFor="request-company">Company name<input id="request-company" value={companyName} onChange={(event) => setCompanyName(event.target.value)} required maxLength={200} /></label>
            <label htmlFor="request-website">Company website<input id="request-website" type="text" inputMode="url" value={companyWebsite} onChange={(event) => setCompanyWebsite(event.target.value)} placeholder="www.example.com" required maxLength={300} /></label>
            <label htmlFor="request-team-size">Team size<select id="request-team-size" value={teamSize} onChange={(event) => setTeamSize(event.target.value)} required><option value="">Select team size</option><option value="1-10">1–10</option><option value="11-50">11–50</option><option value="51-200">51–200</option><option value="201-1000">201–1,000</option><option value="1000+">1,000+</option></select></label>
            {error && <p className="invite-access-error" role="alert">{error}</p>}
            <button className="button" type="submit" disabled={submitting}>{submitting ? "Sending request…" : "Send me an invite"}<span aria-hidden="true">→</span></button>
          </form>
        </>}
      </div>
    </section>
  </main>;
}

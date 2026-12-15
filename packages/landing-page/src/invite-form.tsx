"use client";

import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, useId, useState } from "react";
import s from "./invite-form.module.css";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * "Send me an invite code": an email box and a button that's only active once the address looks
 * right. Sends an invite request (no account needed) and confirms in place. A hidden field catches bots.
 */
export function InviteForm({ tone = "light" }: { tone?: "light" | "brand" }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [trap, setTrap] = useState("");
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const value = email.trim();
  const valid = EMAIL.test(value);
  const showInvalid = touched && value !== "" && !valid;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!valid || state === "sending") return;
    setState("sending");
    setError(null);
    try {
      const response = await fetch("/api/access/invite-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: value, website: trap }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Your request could not be sent. Please try again.");
      setState("sent");
    } catch (reason) {
      setState("idle");
      setError(reason instanceof TypeError ? "Your request could not be sent. Please check your connection and try again." : reason instanceof Error ? reason.message : "Your request could not be sent.");
    }
  }

  return <div className={`${s.root} ${tone === "brand" ? s.onBrand : ""}`}>
    <AnimatePresence mode="wait" initial={false}>
      {state === "sent" ? <motion.div key="sent" className={s.sent} role="status" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <span aria-hidden="true">✓</span>
        <p>Thank you. We&apos;ll review your request and reply to <b>{value}</b> within 24 hours with your invite code.</p>
      </motion.div> : <motion.form key="form" className={s.form} exit={{ opacity: 0, y: -6 }} onSubmit={submit} noValidate>
        <div className={s.row}>
          <label htmlFor={`${id}-email`} className={s.hidden}>Work email</label>
          <input
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="Enter your work email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onBlur={() => setTouched(true)}
            aria-invalid={showInvalid || undefined}
            aria-describedby={showInvalid || error ? `${id}-message` : undefined}
          />
          {/* Honeypot: hidden from people and screen readers. */}
          <input tabIndex={-1} aria-hidden="true" autoComplete="off" value={trap} onChange={(event) => setTrap(event.target.value)} name="website" className={s.trap} />
          <button type="submit" disabled={!valid || state === "sending"}>{state === "sending" ? "Sending…" : "Send me an invite code"}<span aria-hidden="true">→</span></button>
        </div>
        <p id={`${id}-message`} className={`${s.message} ${error || showInvalid ? s.error : ""}`} aria-live="polite">
          {error ?? (showInvalid ? "Enter a valid email address, for example name@company.com." : "")}
        </p>
      </motion.form>}
    </AnimatePresence>
  </div>;
}

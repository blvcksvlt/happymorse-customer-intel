"use client";

// Challenge before you decide: before a PM commits the team to a customer problem, show what could
// make the evidence misleading (rule checks, no AI) and the strongest case against committing (one
// AI call), then require the PM to confirm they weighed it. The server enforces the same rule.
import { useContext, useEffect, useMemo, useState } from "react";
import type { OpportunityView } from "@happymorse/product-intelligence/contracts";
import { checkEvidenceHealth, type EvidenceHealth } from "@happymorse/challenge/evidence-health";
import styles from "@happymorse/design-system/modules/challenge-panel.module.css";
import { DemoWorkspaceContext, send } from "./use-workspace";

type CounterCase = {
  caseAgainst: string;
  risks: Array<{ point: string; citations: string[] }>;
  questions: string[];
  whatWouldChangeIt: string;
  evidenceIsStrong: boolean;
};
type Challenge = {
  id: string;
  health: EvidenceHealth;
  counterCase: CounterCase | null;
  ai: { status: "ok" | "unavailable" | "skipped"; model: string | null; provider: string | null; inputTokens: number | null; outputTokens: number | null; reused: boolean };
  droppedCitations: number;
  acknowledgedAt: string | null;
};

const strengthLabel = { solid: "Evidence looks solid", mixed: "Evidence is mixed", thin: "Evidence is thin" } as const;

function aiLine(challenge: Challenge) {
  const { ai } = challenge;
  if (ai.status === "unavailable") return "The AI counter-case is unavailable right now. The checks above use no AI and are complete.";
  if (ai.status === "skipped") return "No AI was used for this challenge.";
  if (ai.reused) return `Reused the earlier counter-case for the same evidence (${ai.model}). 0 tokens used.`;
  const tokens = (ai.inputTokens ?? 0) + (ai.outputTokens ?? 0);
  return `Counter-case by ${ai.model} on ${ai.provider}, ${tokens > 0 ? `${tokens.toLocaleString()} tokens` : "tokens not reported"}. It may be wrong. Check the cited reports.`;
}

export function ChallengePanel({ opportunity, onChange }: { opportunity: OpportunityView; onChange: (challengeId: string | null) => void }) {
  const demo = useContext(DemoWorkspaceContext);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The product tour has no server: the rule checks run in the browser on the tour's own data.
  const localHealth = useMemo(() => demo ? checkEvidenceHealth(opportunity.supportingFeedback.map((item) => ({
    id: item.id, company: item.company, occurredAt: item.occurredAt, arr: item.arr, segment: item.segment, severity: item.severity,
  }))) : null, [demo, opportunity.supportingFeedback]);

  useEffect(() => {
    onChange(null);
    if (localHealth) {
      setChallenge({ id: "tour", health: localHealth, counterCase: null, ai: { status: "skipped", model: null, provider: null, inputTokens: null, outputTokens: null, reused: false }, droppedCitations: 0, acknowledgedAt: null });
      return;
    }
    let cancelled = false;
    setChallenge(null); setError("");
    send("/api/challenge", { method: "POST", body: JSON.stringify({ action: "run", opportunityId: opportunity.id }) }, "The challenge could not be prepared. Try again.")
      .then((result: Challenge) => {
        // Every Commit asks for a fresh confirmation, even if this evidence was weighed before.
        if (!cancelled) setChallenge({ ...result, acknowledgedAt: null });
      })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "The challenge could not be prepared."); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opportunity.id, localHealth]);

  async function acknowledge(checked: boolean) {
    if (!challenge) return;
    if (!checked) { setChallenge({ ...challenge, acknowledgedAt: null }); onChange(null); return; }
    if (demo) { setChallenge({ ...challenge, acknowledgedAt: new Date().toISOString() }); onChange(challenge.id); return; }
    setBusy(true); setError("");
    try {
      const result: Challenge = await send("/api/challenge", { method: "POST", body: JSON.stringify({ action: "acknowledge", challengeId: challenge.id }) }, "Could not save your confirmation. Try again.");
      setChallenge(result);
      onChange(result.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your confirmation.");
    } finally { setBusy(false); }
  }

  if (error && !challenge) return <div className={styles.panel} role="alert"><p className={styles.summary}>{error}</p></div>;
  if (!challenge) return <div className={styles.panel} aria-busy="true"><p className={styles.summary}>Checking the evidence and preparing the case against…</p></div>;
  const { health, counterCase } = challenge;
  return <section className={styles.panel} data-strength={health.strength} aria-label="Challenge before you decide">
    <div className={styles.header}>
      <h3 className={styles.title}>Before you commit</h3>
      <span className={styles.strength}>{strengthLabel[health.strength]}</span>
    </div>
    <p className={styles.summary}>{health.summary}. These checks use plain rules, not AI.</p>
    {health.findings.length > 0 ? <ul className={styles.list}>
      {health.findings.map((finding) => <li key={finding.id} className={`${styles.finding} ${styles[finding.level]}`}>
        <span className={styles.icon} aria-label={finding.level === "caution" ? "Caution" : "Note"}>{finding.level === "caution" ? "!" : "·"}</span>
        <strong>{finding.title}</strong>
        <p>{finding.detail}</p>
      </li>)}
    </ul> : <p className={styles.summary}>No warning signs in how the evidence is spread.</p>}

    {counterCase && <div className={styles.section}>
      <h4 className={styles.sectionTitle}>The case against committing now</h4>
      <p className={styles.counter}>{counterCase.caseAgainst}</p>
      {counterCase.risks.length > 0 && <ul className={styles.list}>
        {counterCase.risks.map((risk) => <li key={risk.point} className={`${styles.finding} ${styles.note}`}>
          <span className={styles.icon} aria-hidden>–</span>
          <span>{risk.point} {risk.citations.map((key) => <span key={key} className={styles.cite}>[{key}]</span>)}</span>
        </li>)}
      </ul>}
      {counterCase.questions.length > 0 && <>
        <h4 className={styles.sectionTitle}>Answer before committing</h4>
        <ul className={styles.list}>{counterCase.questions.map((question) => <li key={question} className={`${styles.finding} ${styles.note}`}><span className={styles.icon} aria-hidden>?</span><span>{question}</span></li>)}</ul>
      </>}
      <p className={styles.counter}><strong>What would change this:</strong> {counterCase.whatWouldChangeIt}</p>
    </div>}
    <p className={styles.meta}>
      {demo ? "In the live workspace, an AI model also writes the case against committing." : aiLine(challenge)}
      {challenge.droppedCitations > 0 && ` ${challenge.droppedCitations} AI point${challenge.droppedCitations === 1 ? " was" : "s were"} removed because ${challenge.droppedCitations === 1 ? "it" : "they"} cited evidence that doesn't exist.`}
    </p>
    <label className={styles.ack}>
      <input type="checkbox" checked={Boolean(challenge.acknowledgedAt)} disabled={busy} onChange={(event) => acknowledge(event.target.checked)} />
      I've weighed these points and still want to commit.
    </label>
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>;
}

import React, { useEffect, useState } from "react";
import { Box, Checkbox, Heading, Inline, Lozenge, ProgressBar, SectionMessage, Stack, Text } from "@forge/react";
import type { OpportunityView } from "../../shared/contracts";
import { call } from "../call";
import { waitForJob } from "./workspace";
import { panel } from "./ui";

// Challenge before you decide, as in the web app: rule checks on how the evidence is spread (no AI),
// the strongest case against committing (one AI call), and the PM's confirmation that unlocks Commit.

type Challenge = {
  id: string;
  health: { strength: "solid" | "mixed" | "thin"; summary: string; findings: Array<{ id: string; level: "caution" | "note"; title: string; detail: string }> };
  counterCase: null | { caseAgainst: string; risks: Array<{ point: string; citations: string[] }>; questions: string[]; whatWouldChangeIt: string; evidenceIsStrong: boolean };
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
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    onChange(null);
    setChallenge(null);
    setError("");
    call<{ jobId?: string; error?: string }>("startChallenge", { opportunityId: opportunity.id })
      .then((started) => {
        if (started.error || !started.jobId) throw new Error(started.error ?? "The challenge could not be prepared. Try again.");
        return waitForJob<Challenge>(started.jobId);
      })
      // Every Commit asks for a fresh confirmation, even if this evidence was weighed before.
      .then((result) => { if (!cancelled) setChallenge({ ...result, acknowledgedAt: null }); })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "The challenge could not be prepared."); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opportunity.id]);

  async function acknowledge(checked: boolean) {
    if (!challenge) return;
    if (!checked) { setChallenge({ ...challenge, acknowledgedAt: null }); onChange(null); return; }
    setBusy(true);
    setError("");
    try {
      const result = await call<{ challenge?: Challenge; error?: string }>("acknowledgeProblemChallengeV2", { challengeId: challenge.id });
      if (result.error || !result.challenge) throw new Error(result.error ?? "Could not save your confirmation. Try again.");
      setChallenge(result.challenge);
      onChange(result.challenge.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your confirmation.");
    } finally { setBusy(false); }
  }

  if (error && !challenge) return <SectionMessage appearance="error" title="The challenge could not be prepared"><Text>{error}</Text></SectionMessage>;
  if (!challenge) {
    return (
      <Box xcss={panel}>
        <Stack space="space.100">
          <Text>Checking the evidence and preparing the case against…</Text>
          <ProgressBar isIndeterminate ariaLabel="Preparing the challenge" />
        </Stack>
      </Box>
    );
  }
  const { health, counterCase } = challenge;
  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Before you commit</Heading>
          <Lozenge appearance={health.strength === "solid" ? "success" : health.strength === "mixed" ? "moved" : "removed"}>{strengthLabel[health.strength]}</Lozenge>
        </Inline>
        <Text>{`${health.summary}. These checks use plain rules, not AI.`}</Text>
        {health.findings.length > 0 ? (
          <Stack space="space.100">
            {health.findings.map((finding) => (
              <SectionMessage key={finding.id} appearance={finding.level === "caution" ? "warning" : "information"} title={finding.title}>
                <Text>{finding.detail}</Text>
              </SectionMessage>
            ))}
          </Stack>
        ) : <Text color="color.text.subtle">No warning signs in how the evidence is spread.</Text>}
        {counterCase ? (
          <Stack space="space.100">
            <Heading size="xsmall">The case against committing now</Heading>
            <Text>{counterCase.caseAgainst}</Text>
            {counterCase.risks.map((risk) => <Text key={risk.point}>{`– ${risk.point}${risk.citations.length ? ` [${risk.citations.join("] [")}]` : ""}`}</Text>)}
            {counterCase.questions.length > 0 ? (
              <Stack space="space.050">
                <Heading size="xsmall">Answer before committing</Heading>
                {counterCase.questions.map((question) => <Text key={question}>{`? ${question}`}</Text>)}
              </Stack>
            ) : null}
            <Text>{`What would change this: ${counterCase.whatWouldChangeIt}`}</Text>
          </Stack>
        ) : null}
        <Text size="small" color="color.text.subtle">
          {`${aiLine(challenge)}${challenge.droppedCitations > 0 ? ` ${challenge.droppedCitations} AI point${challenge.droppedCitations === 1 ? " was" : "s were"} removed because ${challenge.droppedCitations === 1 ? "it" : "they"} cited evidence that doesn't exist.` : ""}`}
        </Text>
        <Checkbox label="I've weighed these points and still want to commit." isChecked={Boolean(challenge.acknowledgedAt)} isDisabled={busy} onChange={(event) => { void acknowledge(Boolean(event.target.checked)); }} />
        {error ? <Text color="color.text.danger">{error}</Text> : null}
      </Stack>
    </Box>
  );
}

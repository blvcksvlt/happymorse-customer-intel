import React, { useEffect, useState } from "react";
import { Box, Checkbox, Heading, Inline, Lozenge, ProgressBar, SectionMessage, Stack, Text } from "@forge/react";
import type { OpportunityView } from "../../shared/contracts";
import { call } from "../call";
import { waitForJob } from "./workspace";
import { panel } from "./ui";
import { readableCounterCase } from "../counter-case";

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

// Plain words about the AI part, with no model names or token counts.
function aiLine(challenge: Challenge) {
  const status = challenge.ai?.status;
  if (status === "unavailable") return "The case against couldn’t be written right now. The checks above don’t need it and are complete.";
  if (status === "skipped") return "";
  return "The case against is written by AI from the customer reports. It may be wrong, so check the reports.";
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
  const { health } = challenge;
  const counterCase = readableCounterCase(challenge.counterCase);
  const note = aiLine(challenge);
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
            {counterCase.caseAgainst ? <Text>{counterCase.caseAgainst}</Text> : null}
            {counterCase.risks.map((risk, index) => <Text key={index}>{`– ${risk}`}</Text>)}
            {counterCase.questions.length > 0 ? (
              <Stack space="space.050">
                <Heading size="xsmall">Answer before committing</Heading>
                {counterCase.questions.map((question, index) => <Text key={index}>{`– ${question}`}</Text>)}
              </Stack>
            ) : null}
            {counterCase.whatWouldChangeIt ? <Text>{`What would change this: ${counterCase.whatWouldChangeIt}`}</Text> : null}
          </Stack>
        ) : null}
        {note ? <Text size="small" color="color.text.subtle">{note}</Text> : null}
        <Checkbox label="I've weighed these points and still want to commit." isChecked={Boolean(challenge.acknowledgedAt)} isDisabled={busy} onChange={(event) => { void acknowledge(Boolean(event.target.checked)); }} />
        {error ? <Text color="color.text.danger">{error}</Text> : null}
      </Stack>
    </Box>
  );
}

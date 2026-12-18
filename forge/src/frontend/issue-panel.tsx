import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, Heading, Inline, Spinner, Stack, Text } from "@forge/react";
import { call } from "./call";
import type { ChallengeRecord, IssueInsight } from "../types";
import { ChallengeView, ErrorMessage, Explanation, Quotes, ScoreLozenge, StrengthLozenge, TrendLozenge } from "./components";

// Issue panel: who is asking for this issue, how much it matters to them, and a challenge before the
// team commits to it.
type InsightResult = { insight?: IssueInsight; challenge?: ChallengeRecord | null; error?: string };

function App() {
  const [insight, setInsight] = useState<IssueInsight | null>(null);
  const [challenge, setChallenge] = useState<ChallengeRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<InsightResult>("getIssueInsight").then((result) => {
      if (result.error) setError(result.error);
      setInsight(result.insight ?? null);
      setChallenge(result.challenge ?? null);
      setLoading(false);
    });
  }, []);

  const runChallenge = async () => {
    setBusy(true);
    setError(null);
    const result = await call<{ challenge?: ChallengeRecord; error?: string }>("runIssueChallenge");
    if (result.error) setError(result.error);
    setChallenge(result.challenge ?? null);
    setBusy(false);
  };

  const acknowledge = async () => {
    if (!challenge) return;
    setBusy(true);
    const result = await call<{ challenge?: ChallengeRecord; error?: string }>("acknowledgeIssueChallenge", { fingerprint: challenge.fingerprint });
    if (result.error) setError(result.error);
    if (result.challenge) setChallenge(result.challenge);
    setBusy(false);
  };

  if (loading) return <Spinner label="Loading customer evidence" />;
  if (!insight) return <ErrorMessage error={error ?? "Customer evidence could not be loaded."} />;

  return (
    <Stack space="space.200">
      <ErrorMessage error={error} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <ScoreLozenge score={insight.score} />
        <TrendLozenge trend={insight.score?.trend} />
        <StrengthLozenge health={insight.health} />
      </Inline>
      {insight.score ? (
        <Stack space="space.150">
          <Text>{`${insight.score.accountCount} ${insight.score.accountCount === 1 ? "customer" : "customers"}${insight.score.arrLabel ? ` worth ${insight.score.arrLabel} ARR` : ""} asked for this in ${insight.score.feedbackCount} ${insight.score.feedbackCount === 1 ? "report" : "reports"}.`}</Text>
          <Explanation score={insight.score} />
          {insight.problems.length > 0 && <Text size="small">{`Customer problems: ${insight.problems.map((problem) => problem.title).join("; ")}`}</Text>}
          <Heading size="xsmall">What customers said</Heading>
          <Quotes quotes={insight.quotes} />
        </Stack>
      ) : (
        <Text>{insight.tracked
          ? "No customer feedback has been matched to this issue yet. New reports are matched as they arrive."
          : "Happy Morse hasn't seen this issue yet. It is picked up on the next backlog sync."}</Text>
      )}
      {insight.score && !challenge && (
        <Button appearance="primary" isDisabled={busy} onClick={runChallenge}>{busy ? "Challenging…" : "Challenge before committing"}</Button>
      )}
      {challenge && (
        <Stack space="space.100">
          <ChallengeView record={challenge} acknowledged={Boolean(challenge.acknowledgedAt)} busy={busy} onAcknowledge={acknowledge} acknowledgeLabel="I've weighed these points (adds a comment to this issue)" />
          {challenge.acknowledgedAt && <Text size="small" color="color.text.subtle">{`Weighed on ${challenge.acknowledgedAt.slice(0, 10)}. A summary was added as a comment.`}</Text>}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

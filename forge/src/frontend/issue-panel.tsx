import React, { useEffect, useState } from "react";
import ForgeReconciler, { Heading, Inline, Spinner, Stack, Text } from "@forge/react";
import { call } from "./call";
import type { IssueInsight } from "../types";
import { ErrorMessage, Explanation, Quotes, TrendLozenge } from "./components";

// Issue panel: who is asking for this issue and how much it matters to them.
type InsightResult = { insight?: IssueInsight; error?: string };

function App() {
  const [insight, setInsight] = useState<IssueInsight | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    call<InsightResult>("getIssueInsight").then((result) => {
      if (result.error) setError(result.error);
      setInsight(result.insight ?? null);
      setLoading(false);
    });
  }, []);

  if (loading) return <Spinner label="Loading customer evidence" />;
  if (!insight) return <ErrorMessage error={error ?? "Customer evidence could not be loaded."} />;

  return (
    <Stack space="space.200">
      <ErrorMessage error={error} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <TrendLozenge trend={insight.score?.trend} />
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
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

import React, { useEffect, useState } from "react";
import ForgeReconciler, { Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text } from "@forge/react";
import { call } from "./call";
import type { IssueInsight } from "../types";
import { Facts, Quote, trendWord } from "./app/ui";

// Issue panel: which customers are asking for this issue and what they said. Same pieces and colors as
// the Happy Morse app page, so the two read as one product.
type InsightResult = { insight?: IssueInsight; error?: string };

const strengthLabel = { solid: "Strong evidence", mixed: "Mixed evidence", thin: "Thin evidence" } as const;
const strengthColor = { solid: "success", mixed: "moved", thin: "default" } as const;

function App() {
  const [insight, setInsight] = useState<IssueInsight | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    call<InsightResult>("getIssueInsight").then((result) => {
      if (result.error) setError(result.error);
      setInsight(result.insight ?? null);
    }).catch(() => setError("Customer evidence could not be loaded. Try again.")).finally(() => setLoading(false));
  }, []);

  if (loading) return <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Loading customer evidence" /><Text color="color.text.subtle">Loading customer evidence…</Text></Inline>;
  if (!insight) return <SectionMessage appearance="error"><Text>{error ?? "Customer evidence could not be loaded."}</Text></SectionMessage>;
  const { score, health } = insight;
  if (!score) {
    return (
      <Text color="color.text.subtle">{insight.tracked
        ? "No customer feedback is matched to this issue yet. New reports are matched as they arrive."
        : "Happy Morse hasn’t read this issue yet. It is picked up on the next backlog sync."}</Text>
    );
  }
  const trend = trendWord(score.trend);
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="warning"><Text>{error}</Text></SectionMessage> : null}
      {trend || health ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {trend ? <Lozenge appearance="inprogress">{trend}</Lozenge> : null}
          {health ? <Lozenge appearance={strengthColor[health.strength]}>{strengthLabel[health.strength]}</Lozenge> : null}
        </Inline>
      ) : null}
      <Facts items={[
        { label: "Companies", value: String(score.accountCount) },
        { label: "ARR asking", value: score.arrLabel ?? "" },
        { label: "Reports", value: String(score.feedbackCount) },
      ]} />
      {health?.summary ? <Text size="small" color="color.text.subtle">{health.summary}</Text> : null}
      {insight.problems.length > 0 ? <Text size="small">{`Customer problems: ${insight.problems.map((problem) => problem.title).join("; ")}`}</Text> : null}
      {insight.quotes.length > 0 ? (
        <Stack space="space.100">
          <Heading size="xsmall">What customers said</Heading>
          {insight.quotes.map((quote) => (
            <Quote key={quote.key} text={quote.text} who={[quote.company, quote.segment, quote.arrLabel ? `${quote.arrLabel} ARR` : null, quote.occurredAt].filter(Boolean).join(" · ")} />
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

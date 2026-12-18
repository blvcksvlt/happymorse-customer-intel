import React from "react";
import { Box, Checkbox, Heading, Inline, Link, Lozenge, SectionMessage, Stack, Text, xcss } from "@forge/react";
import type { ChallengeRecord, HealthView, Quote, ScoreView } from "../types";

// Pieces shared by the issue panel, the ranked backlog page and the admin page.

const card = xcss({ padding: "space.150", borderRadius: "border.radius", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" });

export function ScoreLozenge({ score }: { score: ScoreView | null }) {
  if (!score) return <Lozenge appearance="default">No customer evidence</Lozenge>;
  const appearance = score.score >= 75 ? "removed" : score.score >= 50 ? "moved" : score.score >= 30 ? "inprogress" : "default";
  return <Lozenge appearance={appearance} isBold>{`Impact ${Math.round(score.score)}`}</Lozenge>;
}

export function TrendLozenge({ trend }: { trend: string | undefined }) {
  if (!trend) return null;
  const appearance = trend === "growing" ? "moved" : trend === "new" ? "new" : trend === "cooling" ? "default" : "inprogress";
  return <Lozenge appearance={appearance}>{trend}</Lozenge>;
}

export function StrengthLozenge({ health }: { health: HealthView | null }) {
  if (!health) return null;
  const appearance = health.strength === "solid" ? "success" : health.strength === "mixed" ? "moved" : "removed";
  return <Lozenge appearance={appearance}>{`Evidence ${health.strength}`}</Lozenge>;
}

export function Quotes({ quotes }: { quotes: Quote[] }) {
  if (quotes.length === 0) return null;
  return (
    <Stack space="space.100">
      {quotes.map((quote) => (
        <Box key={quote.key} xcss={card}>
          <Stack space="space.050">
            <Text size="small" color="color.text.subtle">
              {`${quote.key} · ${quote.company}${quote.segment ? ` · ${quote.segment}` : ""}${quote.arrLabel ? ` · ${quote.arrLabel} ARR` : ""} · ${quote.occurredAt}${quote.severity ? ` · ${quote.severity}` : ""}`}
            </Text>
            <Text>{`“${quote.text}”`}</Text>
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

export function Explanation({ score }: { score: ScoreView | null }) {
  if (!score) return null;
  return (
    <Stack space="space.050">
      {score.explanation.map((line) => <Text key={line} size="small">{`• ${line}`}</Text>)}
    </Stack>
  );
}

export function HealthFindings({ health }: { health: HealthView }) {
  if (health.findings.length === 0) return <Text>No warning signs in how the evidence is spread.</Text>;
  return (
    <Stack space="space.100">
      {health.findings.map((finding) => (
        <Stack key={finding.id} space="space.025">
          <Inline space="space.075" alignBlock="center">
            <Lozenge appearance={finding.level === "caution" ? "moved" : "default"}>{finding.level}</Lozenge>
            <Text weight="semibold">{finding.title}</Text>
          </Inline>
          <Text size="small">{finding.detail}</Text>
        </Stack>
      ))}
    </Stack>
  );
}

/** The challenge: rule findings, the AI counter-case, and the box the PM ticks once they weighed it. */
export function ChallengeView(props: { record: ChallengeRecord; acknowledged: boolean; onAcknowledge: () => void; busy: boolean; acknowledgeLabel?: string }) {
  const { record } = props;
  const counter = record.counterCase;
  return (
    <Stack space="space.200">
      <Heading size="xsmall">How strong is the evidence?</Heading>
      <Inline space="space.100"><StrengthLozenge health={record.health} /><Text size="small">{record.health.summary}</Text></Inline>
      <HealthFindings health={record.health} />
      <Heading size="xsmall">The case against committing now</Heading>
      {counter ? (
        <Stack space="space.100">
          <Text>{counter.caseAgainst}</Text>
          {counter.risks.map((risk) => <Text key={risk.point} size="small">{`• ${risk.point}${risk.citations.length ? ` (${risk.citations.join(", ")})` : ""}`}</Text>)}
          {counter.questions.length > 0 && <Text weight="semibold">Answer first</Text>}
          {counter.questions.map((question) => <Text key={question} size="small">{`• ${question}`}</Text>)}
          <Text size="small" color="color.text.subtle">{`What would change this: ${counter.whatWouldChangeIt}`}</Text>
          {counter.droppedCitations > 0 && <Text size="small" color="color.text.subtle">{`${counter.droppedCitations} point(s) were removed because they cited reports the model was not given.`}</Text>}
          <Text size="small" color="color.text.subtle">{`Written by ${record.model ?? "an AI model"} (Forge LLMs, hosted by Atlassian)${record.inputTokens != null ? ` · ${record.inputTokens} in / ${record.outputTokens ?? 0} out tokens` : ""}. Never a recommendation: you decide.`}</Text>
        </Stack>
      ) : (
        <SectionMessage appearance="warning">
          <Text>{record.aiStatus === "skipped" ? "There are no customer reports to argue from yet." : "The AI part is unavailable right now. The rule checks above still apply."}</Text>
        </SectionMessage>
      )}
      <Checkbox
        isChecked={props.acknowledged}
        isDisabled={props.acknowledged || props.busy}
        label={props.acknowledgeLabel ?? "I've weighed these points"}
        onChange={() => props.onAcknowledge()}
      />
    </Stack>
  );
}

export function ErrorMessage({ error }: { error: string | null }) {
  if (!error) return null;
  return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
}

export function IssueLink({ url, label }: { url: string; label: string }) {
  return url ? <Link href={url}>{label}</Link> : <Text>{label}</Text>;
}

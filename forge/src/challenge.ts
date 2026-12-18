import { chat } from "@forge/llm";
import { kvs } from "@forge/kvs";
import { samplingFor } from "./llm-options";
import { formatArr } from "./shared/account-format";
import { fingerprintOf, healthOf, scoreEvidence } from "./scoring";
import { groundCounterCase, instructions, tool } from "./counter-case";
import type { BackendEvidence, ChallengeRecord } from "./types";

// Challenge before you commit, inside Jira. Plain rules (shared with the web app) check how strong the
// evidence is; then one call to a Claude model hosted by Atlassian (Forge LLMs) writes the strongest
// honest case against committing, citing only the reports it was given. Nothing leaves Atlassian for
// this step. A record per issue and evidence fingerprint is kept in Forge storage, so unchanged
// evidence is never sent to the model twice, and the acknowledgment is tied to that evidence.

const MAX_EVIDENCE = 25;
const MAX_QUOTE = 400;
const model = process.env.HM_LLM_MODEL?.trim() || "claude-sonnet-5-5";

function parseArguments(args: unknown) {
  if (typeof args === "string") return JSON.parse(args);
  return args;
}

export async function counterCase(input: { title: string; description: string; evidence: BackendEvidence[] }) {
  const bounded = input.evidence.slice(-MAX_EVIDENCE);
  const score = scoreEvidence(input.evidence);
  const health = healthOf(input.evidence);
  const structuredInput = {
    problem: { title: input.title, description: input.description.slice(0, 1_500) },
    impact: score ? { score: score.score, trend: score.trend, affectedCompanies: score.accountCount, totalArr: formatArr(score.totalArr) } : null,
    evidenceHealth: health ? { strength: health.strength, summary: health.summary, findings: health.findings.map(({ title, detail }) => ({ title, detail })) } : null,
    evidence: bounded.map((item, index) => ({
      key: `E${index + 1 + (input.evidence.length - bounded.length)}`,
      company: item.company, segment: item.segment, arr: item.arr, source: item.source,
      occurredAt: item.occurredAt.slice(0, 10), severity: item.severity,
      feedback: item.feedbackText.length > MAX_QUOTE ? `${item.feedbackText.slice(0, MAX_QUOTE)}…` : item.feedbackText,
    })),
    omittedOlderReports: Math.max(0, input.evidence.length - bounded.length),
  };
  const response = await chat({
    model,
    ...samplingFor(model, 0.2),
    max_completion_tokens: 900,
    tools: [tool],
    tool_choice: { type: "function", function: { name: tool.function.name } },
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: JSON.stringify(structuredInput) },
    ],
  });
  const call = response.choices[0]?.message.tool_calls?.[0];
  if (!call) throw new Error("The model did not return a counter-case.");
  return {
    counterCase: groundCounterCase(parseArguments(call.function.arguments), input.evidence.length),
    inputTokens: response.usage?.input_tokens ?? null,
    outputTokens: response.usage?.output_tokens ?? null,
  };
}

const storageKey = (subject: string) => `challenge:${subject}`;

export async function latestChallenge(subject: string) {
  return (await kvs.get<ChallengeRecord>(storageKey(subject))) ?? null;
}

/**
 * Runs the challenge for a Jira issue or a customer problem. Reuses the last result when the evidence
 * has not changed and the AI part succeeded. The AI part failing never blocks the PM: the rule checks
 * are still shown.
 */
export async function runChallenge(subject: string, input: { title: string; description: string; evidence: BackendEvidence[] }): Promise<ChallengeRecord> {
  const fingerprint = fingerprintOf(input.evidence);
  const previous = await latestChallenge(subject);
  if (previous && previous.fingerprint === fingerprint && previous.aiStatus === "ok") return { ...previous, acknowledgedAt: null, acknowledgedBy: null };
  const health = healthOf(input.evidence) ?? { strength: "thin" as const, summary: "No customer reports yet", findings: [] };
  let record: ChallengeRecord = {
    fingerprint, health, counterCase: null, aiStatus: "skipped", aiError: null, model: null,
    inputTokens: null, outputTokens: null, createdAt: new Date().toISOString(), acknowledgedBy: null, acknowledgedAt: null,
  };
  if (input.evidence.length > 0) {
    try {
      const result = await counterCase(input);
      record = { ...record, counterCase: result.counterCase, aiStatus: "ok", model, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
    } catch (error) {
      record = { ...record, aiStatus: "unavailable", aiError: error instanceof Error ? error.message.slice(0, 300) : "The AI part is unavailable." };
    }
  }
  await kvs.set(storageKey(subject), record);
  return record;
}

/** Records that the PM weighed the challenge. Refused when the evidence changed since it was shown. */
export async function acknowledgeChallenge(subject: string, fingerprint: string, accountId: string | null) {
  const record = await latestChallenge(subject);
  if (!record || record.fingerprint !== fingerprint) throw new Error("The evidence changed since this challenge was shown. Run it again.");
  const acknowledged = { ...record, acknowledgedBy: accountId ?? "unknown", acknowledgedAt: new Date().toISOString() };
  await kvs.set(storageKey(subject), acknowledged);
  return acknowledged;
}

/** True when the PM acknowledged a challenge for exactly this evidence. */
export async function isAcknowledged(subject: string, fingerprint: string) {
  const record = await latestChallenge(subject);
  return Boolean(record?.acknowledgedAt && record.fingerprint === fingerprint);
}

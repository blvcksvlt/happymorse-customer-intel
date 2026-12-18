import type { CounterCase } from "./types";

// The counter-case prompt, its output schema, and the guard that drops risks citing reports the model
// was not given. Pure, so it is unit-tested without the Forge runtime.

// Same instructions as the web app's decision.challenge task (packages/die/src/defaults.ts).
export const instructions = "You are a careful devil's advocate for a product manager who is about to commit the team to solving the supplied customer problem. Using only the supplied evidence, impact figures, rule-based evidence-health findings, and prior decisions, make the strongest honest case against committing now. Name at most four specific risks, and cite the evidence keys (E1, E2, ...) that each risk rests on; use only keys that appear in the input and leave citations empty when a risk comes from missing evidence. Ask at most three questions the PM should answer before committing. Say what new evidence would change the case. Set evidenceIsStrong to true and keep the risks short when the evidence is broad, recent, and consistent: do not invent doubt. Never recommend accept, reject, or defer, and never invent customers, numbers, quotes, deadlines, or facts. The PM makes the decision.";

export const tool = {
  type: "function" as const,
  function: {
    name: "record_counter_case",
    description: "Record the case against committing now.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["caseAgainst", "risks", "questions", "whatWouldChangeIt", "evidenceIsStrong"],
      properties: {
        caseAgainst: { type: "string", description: "The strongest honest case against committing now, at most 600 characters." },
        risks: {
          type: "array", maxItems: 4,
          items: {
            type: "object", additionalProperties: false, required: ["point", "citations"],
            properties: { point: { type: "string" }, citations: { type: "array", items: { type: "string", pattern: "^E\\d+$" }, maxItems: 5 } },
          },
        },
        questions: { type: "array", maxItems: 3, items: { type: "string" } },
        whatWouldChangeIt: { type: "string" },
        evidenceIsStrong: { type: "boolean" },
      },
    },
  },
};

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validates the model's output and drops risks that cite reports it was not given. */
export function groundCounterCase(raw: unknown, evidenceCount: number): CounterCase {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const valid = (key: string) => /^E\d+$/.test(key) && Number(key.slice(1)) >= 1 && Number(key.slice(1)) <= evidenceCount;
  const risks = (Array.isArray(value.risks) ? value.risks : []).slice(0, 4).map((risk) => {
    const item = (risk && typeof risk === "object" ? risk : {}) as Record<string, unknown>;
    return { point: text(item.point, 300), citations: (Array.isArray(item.citations) ? item.citations : []).filter((key): key is string => typeof key === "string").slice(0, 5) };
  }).filter((risk) => risk.point);
  const grounded = risks.filter((risk) => risk.citations.every(valid));
  const caseAgainst = text(value.caseAgainst, 600);
  if (!caseAgainst) throw new Error("The model returned no counter-case.");
  return {
    caseAgainst,
    risks: grounded,
    questions: (Array.isArray(value.questions) ? value.questions : []).map((question) => text(question, 200)).filter(Boolean).slice(0, 3),
    whatWouldChangeIt: text(value.whatWouldChangeIt, 300) || "New reports from other customers or segments.",
    evidenceIsStrong: value.evidenceIsStrong === true,
    droppedCitations: risks.length - grounded.length,
  };
}


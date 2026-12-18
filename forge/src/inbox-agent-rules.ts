// Pure helpers for the Decision Inbox agent (src/inbox-agent.ts), kept apart so they can be tested.

export type AgentAction = { id: string; label: string; consequence: string };
export type AgentContext = {
  card: { id: string; fingerprint: string; kind: string; question: string; summary: string; view: string; evidence: Array<{ label: string; value: string }>; reasons: string[]; quotes: Array<{ text: string; who: string }> };
  problem: null | { title: string; summary: string; status: string; companies: number; totalArr: number; linkedWork: string | null; reports: Array<{ company: string; customer: string; date: string; arr: number | null; severity: string | null; text: string }> };
  actions: AgentAction[];
};
export type ChatTurn = { role: "user" | "assistant"; content: string };

export const clip = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Bounds everything the page sends before it reaches the model. */
export function boundContext(raw: unknown): AgentContext {
  const input = (raw ?? {}) as Partial<AgentContext>;
  const card = (input.card ?? {}) as Partial<AgentContext["card"]>;
  const problem = input.problem as AgentContext["problem"] | undefined;
  return {
    card: {
      id: clip(card.id, 300), fingerprint: clip(card.fingerprint, 500), kind: clip(card.kind, 40),
      question: clip(card.question, 400), summary: clip(card.summary, 1_000), view: clip(card.view, 1_000),
      evidence: (Array.isArray(card.evidence) ? card.evidence : []).slice(0, 10).map((item) => ({ label: clip(item?.label, 60), value: clip(item?.value, 120) })),
      reasons: (Array.isArray(card.reasons) ? card.reasons : []).slice(0, 8).map((item) => clip(item, 300)),
      quotes: (Array.isArray(card.quotes) ? card.quotes : []).slice(0, 5).map((item) => ({ text: clip(item?.text, 400), who: clip(item?.who, 120) })),
    },
    problem: problem && typeof problem === "object" ? {
      title: clip(problem.title, 200), summary: clip(problem.summary, 1_000), status: clip(problem.status, 40),
      companies: Number(problem.companies) || 0, totalArr: Number(problem.totalArr) || 0, linkedWork: problem.linkedWork ? clip(problem.linkedWork, 200) : null,
      reports: (Array.isArray(problem.reports) ? problem.reports : []).slice(0, 25).map((item) => ({
        company: clip(item?.company, 120), customer: clip(item?.customer, 120), date: clip(item?.date, 10),
        arr: typeof item?.arr === "number" ? item.arr : null, severity: item?.severity ? clip(item.severity, 20) : null, text: clip(item?.text, 400),
      })),
    } : null,
    actions: (Array.isArray(input.actions) ? input.actions : []).slice(0, 12).map((item) => ({ id: clip(item?.id, 40), label: clip(item?.label, 80), consequence: clip(item?.consequence, 300) })),
  };
}


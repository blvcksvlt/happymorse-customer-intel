// The AI counter-case as plain sentences: only the parts that have words, no evidence keys like [E1].

const words = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : "";

/** The counter-case with only the parts that have words in them, whatever shape it arrived in. */
export function readableCounterCase(raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const risks = (Array.isArray(value.risks) ? value.risks : [])
    .map((risk) => words(risk) || (risk && typeof risk === "object"
      ? ["point", "text", "risk", "description", "detail"].map((key) => words((risk as Record<string, unknown>)[key])).find(Boolean) ?? ""
      : ""))
    .map((text) => text.replace(/\s*\[E\d+\]/g, "").trim())
    .filter(Boolean);
  const questions = (Array.isArray(value.questions) ? value.questions : []).map(words).filter(Boolean);
  const caseAgainst = words(value.caseAgainst);
  const whatWouldChangeIt = words(value.whatWouldChangeIt) || Object.entries(value).filter(([key]) => /chang/i.test(key)).map(([, text]) => words(text)).find(Boolean) || "";
  if (!caseAgainst && risks.length === 0 && questions.length === 0 && !whatWouldChangeIt) return null;
  return { caseAgainst, risks, questions, whatWouldChangeIt };
}

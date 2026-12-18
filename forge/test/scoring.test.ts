import { describe, expect, test } from "bun:test";
import { groundCounterCase } from "../src/counter-case";
import { feedbackRows, parseCsv } from "../src/csv";
import { adfToText } from "../src/issue-record";
import { fingerprintOf, healthOf, quotesFrom, scoreEvidence } from "../src/scoring";
import type { BackendEvidence } from "../src/types";

const now = new Date("2026-12-18T12:00:00Z");
function report(id: string, company: string, daysAgo: number, extra: Partial<BackendEvidence> = {}): BackendEvidence {
  return {
    id, feedbackText: `Report ${id}`, customerName: "A", company, source: "support", accountId: null,
    occurredAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), arr: null, currency: "USD",
    segment: "Enterprise", severity: "medium", urgency: "medium", confidence: 0.9, via: "direct", ...extra,
  };
}

describe("scoring in Forge", () => {
  test("no evidence means no score", () => {
    expect(scoreEvidence([], now)).toBeNull();
    expect(healthOf([])).toBeNull();
  });

  test("more customers and revenue rank higher", () => {
    const narrow = scoreEvidence([report("1", "Acme", 3, { arr: 20_000 })], now)!;
    const broad = scoreEvidence([
      report("1", "Acme", 3, { arr: 20_000 }), report("2", "Birch", 5, { arr: 90_000 }),
      report("3", "Cedar", 2, { arr: 140_000, severity: "high" }), report("4", "Dune", 1, { arr: 60_000 }),
    ], now)!;
    expect(broad.score).toBeGreaterThan(narrow.score);
    expect(broad.accountCount).toBe(4);
    expect(broad.arrLabel).toBe("$310k");
    expect(broad.explanation[0]).toContain("4 companies");
  });

  test("a single customer is flagged as thin evidence", () => {
    const health = healthOf([report("1", "Acme", 3), report("2", "Acme", 4)])!;
    expect(health.findings.map((finding) => finding.id)).toContain("single_account");
    expect(health.strength).not.toBe("solid");
  });

  test("fingerprint changes when evidence changes", () => {
    const one = [report("1", "Acme", 3)];
    expect(fingerprintOf(one)).toBe(fingerprintOf([...one]));
    expect(fingerprintOf(one)).not.toBe(fingerprintOf([...one, report("2", "Birch", 1)]));
  });

  test("quotes keep date-order keys and put severe reports first", () => {
    const quotes = quotesFrom([report("1", "Acme", 9), report("2", "Birch", 5, { severity: "critical" }), report("3", "Cedar", 1)], 2);
    expect(quotes[0]).toMatchObject({ key: "E2", company: "Birch" });
    expect(quotes).toHaveLength(2);
  });
});

describe("counter-case grounding", () => {
  test("drops risks citing reports the model was not given", () => {
    const result = groundCounterCase({
      caseAgainst: "Only two customers asked.",
      risks: [{ point: "One customer dominates", citations: ["E1"] }, { point: "Invented", citations: ["E9"] }],
      questions: ["Is this still a problem?"],
      whatWouldChangeIt: "Reports from SMB customers.",
      evidenceIsStrong: false,
    }, 2);
    expect(result.risks).toHaveLength(1);
    expect(result.droppedCitations).toBe(1);
  });

  test("refuses an empty answer", () => {
    expect(() => groundCounterCase({ risks: [] }, 3)).toThrow();
  });
});

describe("helpers", () => {
  test("CSV import keeps known columns and quoted commas", () => {
    const rows = feedbackRows('feedbackText,customerName,company,source,date,extra\n"Slow, very slow",Ana,Acme,email,2026-12-01,x\n');
    expect(rows).toEqual([{ feedbackText: "Slow, very slow", customerName: "Ana", company: "Acme", source: "email", date: "2026-12-01" }]);
    expect(parseCsv("")).toEqual([]);
  });

  test("ADF flattens to text", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }, { type: "text", text: " world" }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }] };
    expect(adfToText(doc)).toContain("Hello world");
    expect(adfToText(doc)).toContain("one");
  });
});

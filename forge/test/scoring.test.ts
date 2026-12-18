import { describe, expect, test } from "bun:test";
import { parseCsvRows } from "../src/csv";
import { adfToText } from "../src/issue-record";
import { fingerprintOf, healthOf, quotesFrom, scoreEvidence } from "../src/scoring";
import type { BackendEvidence } from "../src/types";
import { seriousnessText } from "../src/shared/impact";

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

describe("helpers", () => {
  test("CSV keeps quoted commas", () => {
    expect(parseCsvRows('feedbackText,company\n"Slow, very slow",Acme\n')).toEqual([["feedbackText", "company"], ["Slow, very slow", "Acme"]]);
    expect(parseCsvRows("")).toEqual([]);
  });

  test("ADF flattens to text", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }, { type: "text", text: " world" }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }] };
    expect(adfToText(doc)).toContain("Hello world");
    expect(adfToText(doc)).toContain("one");
  });
});

test("severity and urgency read as plain words", () => {
  expect(seriousnessText(2, 0)).toBe("At least one customer finds it serious, but no one needs it urgently");
  expect(seriousnessText(3, 3)).toBe("At least one customer finds it critical, and at least one needs it right away");
  expect(seriousnessText(0, 2)).toBe("No customer finds it serious, but at least one needs it soon");
  expect(seriousnessText(1, 1)).toBe("No customer says it is serious or urgent");
});

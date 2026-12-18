import { describe, expect, test } from "bun:test";
import { checkEvidenceHealth, evidenceFingerprint, type HealthEvidence } from "./evidence-health";

const now = new Date("2026-12-15T12:00:00Z");
const item = (overrides: Partial<HealthEvidence> & { id: string; company: string }): HealthEvidence => ({
  occurredAt: "2026-12-01", arr: 50_000, segment: "Mid-market", source: "intercom", severity: "medium", ...overrides,
});
const ids = (health: ReturnType<typeof checkEvidenceHealth>) => health.findings.map((finding) => finding.id);

describe("checkEvidenceHealth", () => {
  test("broad, recent, varied evidence is solid", () => {
    const health = checkEvidenceHealth([
      item({ id: "1", company: "A", occurredAt: "2026-11-02", segment: "SMB", source: "email" }),
      item({ id: "2", company: "B", occurredAt: "2026-11-20", segment: "Enterprise", arr: 60_000 }),
      item({ id: "3", company: "C", occurredAt: "2026-12-05", source: "zendesk", arr: 40_000 }),
      item({ id: "4", company: "D", occurredAt: "2026-12-10" }),
    ], now);
    expect(health.findings).toEqual([]);
    expect(health.strength).toBe("solid");
    expect(health.summary).toBe("4 reports from 4 customers in 3 segments");
  });

  test("one customer repeating itself is thin", () => {
    const health = checkEvidenceHealth([
      item({ id: "1", company: "Acme" }), item({ id: "2", company: "acme " }),
    ], now);
    expect(ids(health)).toContain("single_account");
    expect(ids(health)).toContain("thin_evidence");
    expect(health.strength).toBe("thin");
    expect(health.stats.accounts).toBe(1);
  });

  test("flags revenue concentration without double-counting an account's ARR", () => {
    const health = checkEvidenceHealth([
      item({ id: "1", company: "Big", arr: 400_000 }), item({ id: "2", company: "Big", arr: 400_000 }),
      item({ id: "3", company: "Small", arr: 20_000 }), item({ id: "4", company: "Tiny", arr: 10_000 }),
    ], now);
    expect(health.stats.totalArr).toBe(430_000);
    expect(health.findings.find((finding) => finding.id === "arr_concentration")?.title).toBe("Big is 93% of the revenue at stake");
  });

  test("flags stale evidence, bursts, one channel and low confidence", () => {
    const stale = checkEvidenceHealth([
      item({ id: "1", company: "A", occurredAt: "2026-08-01" }), item({ id: "2", company: "B", occurredAt: "2026-08-02" }),
      item({ id: "3", company: "C", occurredAt: "2026-08-02", confidence: 0.3 }),
    ], now);
    expect(ids(stale)).toEqual(expect.arrayContaining(["stale", "burst", "single_channel", "low_confidence"]));
  });

  test("notes segment concentration, missing revenue and a lone critical report", () => {
    const health = checkEvidenceHealth([
      item({ id: "1", company: "A", segment: "Enterprise", arr: null, severity: "critical" }),
      item({ id: "2", company: "B", segment: "Enterprise", arr: null, occurredAt: "2026-11-01", source: "email" }),
      item({ id: "3", company: "C", segment: "Enterprise", occurredAt: "2026-11-15" }),
    ], now);
    expect(ids(health)).toEqual(expect.arrayContaining(["segment_concentration", "missing_arr", "lone_critical"]));
  });

  test("handles no evidence without throwing", () => {
    const health = checkEvidenceHealth([], now);
    expect(health.strength).toBe("mixed");
    expect(ids(health)).toEqual(["thin_evidence"]);
  });
});

describe("evidenceFingerprint", () => {
  test("ignores order and changes when evidence changes", () => {
    const a = evidenceFingerprint([{ id: "1", occurredAt: "2026-12-01" }, { id: "2", occurredAt: "2026-12-02" }]);
    const b = evidenceFingerprint([{ id: "2", occurredAt: "2026-12-02" }, { id: "1", occurredAt: "2026-12-01" }]);
    const c = evidenceFingerprint([{ id: "1", occurredAt: "2026-12-01" }, { id: "3", occurredAt: "2026-12-02" }]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

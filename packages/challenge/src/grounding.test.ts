import { describe, expect, mock, test } from "bun:test";

// The service module imports the database and DIE; only the pure grounding guard is tested here.
mock.module("@happymorse/database", () => ({ getDatabase: () => { throw new Error("no database in tests"); }, schema: {} }));
mock.module("@happymorse/die", () => ({ executeDieTask: () => { throw new Error("no model in tests"); } }));
mock.module("@happymorse/product-intelligence", () => ({ getOpportunityEvidence: () => [] }));
const { keepGroundedRisks } = await import("./service");

describe("keepGroundedRisks", () => {
  test("drops risks that cite evidence the model was never given", () => {
    const { output, dropped } = keepGroundedRisks({
      caseAgainst: "x", questions: [], whatWouldChangeIt: "y", evidenceIsStrong: false,
      risks: [
        { point: "grounded", citations: ["E1", "E2"] },
        { point: "invented", citations: ["E9"] },
        { point: "missing evidence", citations: [] },
      ],
    }, 3);
    expect(output.risks.map((risk) => risk.point)).toEqual(["grounded", "missing evidence"]);
    expect(dropped).toBe(1);
  });
});

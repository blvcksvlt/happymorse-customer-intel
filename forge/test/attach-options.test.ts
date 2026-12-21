import { describe, expect, test } from "bun:test";
import { documentChoices, parseDocumentValue } from "../src/frontend/app/attach-options";
import type { ArtifactView } from "../src/shared/contracts";

const doc = (id: string, type: string, current: number, updatedAt: string, opportunityId = "p1") =>
  ({ id, type, title: `${type} title`, opportunityId, currentVersion: current, updatedAt, versions: Array.from({ length: current }, (_, index) => ({ version: index + 1 })) }) as unknown as ArtifactView;

describe("document choices", () => {
  const artifacts = [doc("b", "Opportunity Brief", 1, "2026-12-20"), doc("a", "PRD", 2, "2026-12-19"), doc("e", "Customer Email", 1, "2026-12-21"), doc("x", "PRD", 1, "2026-12-21", "p2")];
  test("from a problem: its PRD first, every version, newest first, and no customer email", () => {
    const { options, initial } = documentChoices(artifacts, "opportunity", "p1");
    expect(options.map((item) => item.label)).toEqual(["PRD · Version 2 (latest)", "PRD · Version 1", "Opportunity Brief · Version 1 (latest)", "Don’t attach a document"]);
    expect(initial).toBe("a:2");
  });
  test("from a document: that document first", () => {
    expect(documentChoices(artifacts, "artifact", "b").initial).toBe("b:1");
  });
  test("no documents: nothing attached", () => {
    expect(documentChoices([], "opportunity", "p1").initial).toBe("none");
    expect(parseDocumentValue("none")).toBeNull();
    expect(parseDocumentValue("a:2")).toEqual({ id: "a", version: 2 });
  });
});

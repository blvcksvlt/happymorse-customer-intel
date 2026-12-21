import { describe, expect, test } from "bun:test";
import { revisionAction, revisionProblem } from "./revision-guard";

describe("revision requests", () => {
  test("actions are not edits", () => {
    expect(revisionAction("add it to jira")).toBe("jira");
    expect(revisionAction("attach this to KAN-10")).toBe("jira");
    expect(revisionAction("send to Jira")).toBe("jira");
    expect(revisionAction("export as pdf")).toBe("pdf");
    expect(revisionAction("download it as a Word file")).toBe("doc");
    expect(revisionAction("attach the pdf to jira")).toBe("jira-file");
    expect(revisionAction("add it to KAN-10 as a Word file")).toBe("jira-file");
  });
  test("content changes are edits", () => {
    expect(revisionAction("add success metrics as a table")).toBeNull();
    expect(revisionAction("add a section on Jira permissions")).toBeNull();
    expect(revisionAction("make it shorter")).toBeNull();
  });
  test("answers about itself are not saved", () => {
    expect(revisionProblem("# PRD\n\nText", "I don’t have access to update Jira from here. No issue was created.\n\n# PRD\n\nText")).not.toBeNull();
    expect(revisionProblem("# PRD\n\nText", "# PRD\n\nText")).not.toBeNull();
    expect(revisionProblem("# PRD\n\nText", "# PRD\n\nBetter text")).toBeNull();
  });
});

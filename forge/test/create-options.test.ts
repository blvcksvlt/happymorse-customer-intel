import { describe, expect, test } from "bun:test";
import { layout, optionalFields, readScreen } from "../src/create-options";

const screen = readScreen([
  { fieldId: "summary" }, { fieldId: "labels" }, { fieldId: "priority", allowedValues: [{ id: "2", name: "High" }] },
  { fieldId: "assignee" }, { fieldId: "parent" }, { fieldId: "customfield_10020", custom: "com.pyxis.greenhopper.jira:gh-sprint" },
]);

describe("create options", () => {
  test("reads the sprint field and priorities", () => {
    expect(screen.sprintFieldId).toBe("customfield_10020");
    expect(screen.priorities).toEqual([{ id: "2", name: "High" }]);
  });
  test("keeps only fields the screen shows and always labels happy-morse", () => {
    const fields = optionalFields(screen, { priority: "High", componentIds: ["7"], labels: ["billing"], sprintId: 4 }, { parent: "KAN-1", sprint: true });
    expect(fields).toEqual({ labels: ["happy-morse", "billing"], parent: { key: "KAN-1" }, priority: { name: "High" }, customfield_10020: 4 });
  });
  test("leaves the sprint off when not asked", () => {
    expect(optionalFields(screen, { sprintId: 4 }, {})).toEqual({ labels: ["happy-morse"] });
  });
  test("an epic at the top takes the tickets as children", () => {
    const types = [{ id: "1", name: "Epic", hierarchyLevel: 1 }, { id: "2", name: "Story", hierarchyLevel: 0 }, { id: "3", name: "Subtask", subtask: true, hierarchyLevel: -1 }];
    expect(layout(types, "1")).toMatchObject({ topIsParent: true, topInSprint: false, childrenAs: "children" });
    expect(layout(types, "2")).toMatchObject({ topIsParent: false, topInSprint: true, childrenAs: "subtasks", subtaskTypeId: "3" });
    expect(layout(types.slice(0, 2), "2").childrenAs).toBe("standalone");
  });
});

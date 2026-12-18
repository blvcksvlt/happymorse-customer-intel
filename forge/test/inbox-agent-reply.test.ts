import { describe, expect, test } from "bun:test";
import { readChoices, readReply, textOf } from "../src/inbox-agent-rules";
import { readableCounterCase } from "../src/frontend/counter-case";

const ids = ["commit", "doc-prd"];

describe("chat replies", () => {
  test("reads content parts instead of showing [object Object]", () => {
    expect(textOf([{ type: "text", text: "Hello" }, { type: "text", text: "there" }])).toBe("Hello\nthere");
    const reply = readReply({ content: [{ type: "text", text: "It needs committing first." }] }, ids);
    expect(reply).toEqual({ answer: "It needs committing first.", actionId: null });
  });

  test("reads JSON written as text, with or without a code fence", () => {
    expect(readReply({ content: '```json\n{"answer":"Drafting a PRD.","actionId":"doc-prd"}\n```' }, ids)).toEqual({ answer: "Drafting a PRD.", actionId: "doc-prd" });
    expect(readReply({ content: [{ type: "text", text: 'Sure. {"answer":"Commit first.","actionId":"commit"}' }] }, ids)).toEqual({ answer: "Commit first.", actionId: "commit" });
  });

  test("reads tool calls and drops unknown actions", () => {
    expect(readReply({ tool_calls: [{ function: { arguments: { answer: "Ok", actionId: "delete-everything" } } }] }, ids)).toEqual({ answer: "Ok", actionId: null });
    expect(readChoices({ content: '{"choices":[{"id":"commit","label":"Go"},{"id":"doc-prd","label":"PRD"}]}' })).toHaveLength(2);
  });

  test("never shows raw JSON", () => {
    expect(readReply({ content: '{"something":"else"}' }, ids).answer).toBe("I couldn’t answer that. Try asking another way.");
  });
});

describe("counter-case display", () => {
  test("skips missing parts and drops evidence keys", () => {
    const view = readableCounterCase({ caseAgainst: "Only two accounts.", risks: [{ citations: ["E1", "E2"] }, { point: "Small sample [E1]", citations: ["E1"] }], questions: [], whatWouldChangeIt: undefined });
    expect(view).toEqual({ caseAgainst: "Only two accounts.", risks: ["Small sample"], questions: [], whatWouldChangeIt: "" });
    expect(readableCounterCase({ risks: [{ citations: [] }] })).toBeNull();
  });
});

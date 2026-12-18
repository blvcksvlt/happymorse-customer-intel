import { expect, test } from "bun:test";
import { samplingFor } from "../src/llm-options";

test("newer Claude models get no temperature", () => {
  expect(samplingFor("claude-sonnet-5-5", 0.2)).toEqual({});
  expect(samplingFor("claude-opus-4-7", 0.2)).toEqual({});
  expect(samplingFor("claude-haiku-5-5", 0)).toEqual({});
  expect(samplingFor("claude-sonnet-4-6", 0.2)).toEqual({ temperature: 0.2 });
});

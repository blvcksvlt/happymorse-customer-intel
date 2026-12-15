import { createAnthropic } from "@ai-sdk/anthropic";
import { createCohere } from "@ai-sdk/cohere";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createXai } from "@ai-sdk/xai";

export type ModelId = `${string}:${string}`;
export type SupportedProvider = "openai" | "anthropic" | "google" | "xai" | "mistral" | "groq" | "deepseek" | "cohere";

export function createConfiguredLanguageModel(input: {
  provider: SupportedProvider;
  modelId: string;
  apiKey: string;
}) {
  if (input.provider === "openai") return createOpenAI({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "anthropic") return createAnthropic({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "google") return createGoogleGenerativeAI({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "xai") return createXai({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "mistral") return createMistral({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "groq") return createGroq({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "deepseek") return createDeepSeek({ apiKey: input.apiKey })(input.modelId);
  if (input.provider === "cohere") return createCohere({ apiKey: input.apiKey })(input.modelId);
  throw new Error(`Unsupported DIE provider: ${input.provider}`);
}

export function createConfiguredEmbeddingModel(input: {
  provider: SupportedProvider;
  modelId: string;
  apiKey: string;
}) {
  if (input.provider === "openai") return createOpenAI({ apiKey: input.apiKey }).embedding(input.modelId as never);
  if (input.provider === "google") return createGoogleGenerativeAI({ apiKey: input.apiKey }).embedding(input.modelId as never);
  if (input.provider === "mistral") return createMistral({ apiKey: input.apiKey }).embedding(input.modelId as never);
  if (input.provider === "cohere") return createCohere({ apiKey: input.apiKey }).embedding(input.modelId as never);
  throw new Error(`${input.provider} does not expose an embedding model through the configured AI SDK provider. Assign retrieval.embedding to OpenAI, Google, Mistral, or Cohere.`);
}

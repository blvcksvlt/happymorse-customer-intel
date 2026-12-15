export { createConfiguredEmbeddingModel, createConfiguredLanguageModel } from "./registry";
export type { ModelId, SupportedProvider } from "./registry";
export {
  Output,
  embed,
  embedMany,
  generateObject,
  generateText,
  streamObject,
  streamText,
  tool,
} from "ai";
export type { EmbeddingModel, LanguageModel, Tool } from "ai";

import type { DieProvider, ModelCapability } from "./contracts";

export type DiscoveredModel = { id: string; label: string; capabilities?: ModelCapability[] };

function knownCapabilities(provider: DieProvider, id: string): ModelCapability[] {
  if (provider === "openai" && /^text-embedding-/.test(id)) return ["embedding"];
  if (provider === "openai" && /^(gpt-|o[134](-|$)|chatgpt-)/.test(id) && !/image|audio|transcrib|tts|realtime/.test(id)) return ["language"];
  if (provider === "anthropic" && /^claude-/.test(id)) return ["language"];
  if (provider === "xai") return ["language"]; // The discovery endpoint lists language models only.
  if (provider === "deepseek" && ["deepseek-chat", "deepseek-reasoner"].includes(id)) return ["language"];
  if (provider === "mistral" && ["mistral-embed", "codestral-embed"].includes(id)) return ["embedding"];
  return []; // Unknown models require an explicit owner declaration.
}

type ProviderRequest = {
  url: string;
  headers: Record<string, string>;
  extract: (payload: unknown) => DiscoveredModel[];
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function rows(value: unknown, key: string): Array<Record<string, unknown>> {
  const payload = record(value);
  const source = Array.isArray(value) ? value : payload[key];
  return Array.isArray(source) ? source.map(record) : [];
}

function idModels(value: unknown, key = "data") {
  return rows(value, key).flatMap((item) => {
    const id = typeof item.id === "string" ? item.id : "";
    if (!id) return [];
    const label = typeof item.display_name === "string" ? item.display_name : id;
    const metadata = record(item.capabilities);
    const capabilities: ModelCapability[] = [];
    if (metadata.completion_chat === true) capabilities.push("language");
    if (metadata.embeddings === true) capabilities.push("embedding");
    return [{ id, label, ...(Object.keys(metadata).length ? { capabilities } : {}) }];
  });
}

function requestFor(provider: DieProvider, apiKey: string): ProviderRequest {
  const bearer = { authorization: `Bearer ${apiKey}` };
  switch (provider) {
    case "openai": return { url: "https://api.openai.com/v1/models", headers: bearer, extract: (value) => idModels(value) };
    case "anthropic": return {
      url: "https://api.anthropic.com/v1/models?limit=1000",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      extract: (value) => idModels(value),
    };
    case "google": return {
      url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      headers: { "x-goog-api-key": apiKey },
      extract: (value) => rows(value, "models").flatMap((item) => {
        const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : [];
        const name = typeof item.name === "string" ? item.name.replace(/^models\//, "") : "";
        if (!name || (!methods.includes("generateContent") && !methods.includes("embedContent"))) return [];
        const capabilities: ModelCapability[] = [];
        if (methods.includes("generateContent")) capabilities.push("language");
        if (methods.includes("embedContent")) capabilities.push("embedding");
        return [{ id: name, label: typeof item.displayName === "string" ? item.displayName : name, capabilities }];
      }),
    };
    case "xai": return { url: "https://api.x.ai/v1/language-models", headers: bearer, extract: (value) => idModels(value, "models") };
    case "mistral": return { url: "https://api.mistral.ai/v1/models", headers: bearer, extract: (value) => idModels(value) };
    case "groq": return { url: "https://api.groq.com/openai/v1/models", headers: bearer, extract: (value) => idModels(value) };
    case "deepseek": return { url: "https://api.deepseek.com/models", headers: bearer, extract: (value) => idModels(value) };
    case "cohere": return {
      url: "https://api.cohere.com/v1/models?page_size=1000",
      headers: bearer,
      extract: (value) => rows(value, "models").flatMap((item) => {
        const id = typeof item.name === "string" ? item.name : "";
        const endpoints = Array.isArray(item.endpoints) ? item.endpoints : [];
        const capabilities: ModelCapability[] = [];
        if (endpoints.includes("chat")) capabilities.push("language");
        if (endpoints.includes("embed")) capabilities.push("embedding");
        return id ? [{ id, label: id, capabilities }] : [];
      }),
    };
  }
}

export async function discoverProviderModels(provider: DieProvider, rawApiKey: string): Promise<DiscoveredModel[]> {
  const apiKey = rawApiKey.trim();
  if (!apiKey) throw new Error("Enter an API key before fetching models");
  const request = requestFor(provider, apiKey);
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "GET",
      headers: { accept: "application/json", ...request.headers },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(`Could not connect to ${provider}. Check the provider status and try again.`);
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error(`The ${provider} API key is invalid or lacks model access.`);
    if (response.status === 429) throw new Error(`${provider} rate-limited the model request. Try again shortly.`);
    throw new Error(`${provider} model discovery failed with status ${response.status}.`);
  }
  const discovered = request.extract(await response.json()).map((model) => ({
    ...model, capabilities: model.capabilities ?? knownCapabilities(provider, model.id),
  }));
  const unique = new Map(discovered.filter((model) => model.id).map((model) => [model.id, model]));
  const models = [...unique.values()].sort((a, b) => a.label.localeCompare(b.label));
  if (models.length === 0) throw new Error(`${provider} accepted the key but returned no compatible models.`);
  return models;
}

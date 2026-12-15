import { createConfiguredEmbeddingModel, createConfiguredLanguageModel, embed, generateText } from "@happymorse/ai";
import { getDatabase, schema } from "@happymorse/database";
import { and, desc, eq, inArray, max, sql } from "drizzle-orm";
import type { z } from "zod";
import { dieProviderSchema, dieTaskSchema, dieTasks, type DieProvider, type DieTask } from "./contracts";
import { decryptProviderSecret, encryptProviderSecret } from "./crypto";
import { discoverProviderModels } from "./provider-discovery";
import { modelCapabilitySchema, taskCapability, type ModelCapability } from "./contracts";
import { executeDieEmbedding, executeDieTask, initializeDieRegistry, schemaForTask } from "./runtime";

export async function getDieAdminSnapshot() {
  await initializeDieRegistry();
  const db = getDatabase();
  const [allPrompts, versions, providers, models, allRoutes, policies, runs, workflows] = await Promise.all([
    db.select().from(schema.diePrompts).orderBy(schema.diePrompts.task),
    db.select().from(schema.diePromptVersions).orderBy(desc(schema.diePromptVersions.createdAt)),
    db.select({
      id: schema.dieProviders.id,
      name: schema.dieProviders.name,
      provider: schema.dieProviders.provider,
      keyLastFour: schema.dieProviders.keyLastFour,
      enabled: schema.dieProviders.enabled,
      lastTestedAt: schema.dieProviders.lastTestedAt,
      lastTestStatus: schema.dieProviders.lastTestStatus,
      createdAt: schema.dieProviders.createdAt,
      updatedAt: schema.dieProviders.updatedAt,
    }).from(schema.dieProviders).orderBy(schema.dieProviders.name),
    db.select().from(schema.dieModels).orderBy(schema.dieModels.displayName),
    db.select().from(schema.dieTaskRoutes).orderBy(schema.dieTaskRoutes.task),
    db.select().from(schema.diePolicies).orderBy(schema.diePolicies.key),
    db.select().from(schema.dieRuns).orderBy(desc(schema.dieRuns.createdAt)).limit(200),
    db.select().from(schema.feedbackPipelineRuns).orderBy(desc(schema.feedbackPipelineRuns.createdAt)).limit(100),
  ]);
  const prompts = allPrompts.filter((prompt) => dieTasks.includes(prompt.task as DieTask));
  const routes = allRoutes.filter((route) => dieTaskSchema.safeParse(route.task).success);
  return {
    prompts: prompts.map((prompt) => ({
      ...prompt,
      versions: versions.filter((version) => version.promptId === prompt.id),
    })),
    providers,
    models,
    routes,
    configurations: providers.map((provider) => {
      const providerModels = models.filter((model) => model.providerId === provider.id);
      const selectedModel = providerModels.find((model) => model.enabled) ?? providerModels[0] ?? null;
      const modelIds = new Set(providerModels.map((model) => model.id));
      return {
        ...provider,
        model: selectedModel ? {
          id: selectedModel.id,
          modelId: selectedModel.modelId,
          displayName: selectedModel.displayName,
          capabilities: selectedModel.capabilities,
        } : null,
        tasks: routes.filter((route) => route.primaryModelId && modelIds.has(route.primaryModelId)).map((route) => route.task),
      };
    }),
    policies,
    runs,
    workflows,
  };
}

async function providerById(id: string) {
  const [provider] = await getDatabase().select().from(schema.dieProviders).where(eq(schema.dieProviders.id, id)).limit(1);
  if (!provider) throw new Error("AI configuration was not found");
  return provider;
}

export async function discoverConfigurationModels(input: { provider: DieProvider; apiKey?: string; configurationId?: string }) {
  const provider = dieProviderSchema.parse(input.provider);
  let key = input.apiKey?.trim();
  if (!key && input.configurationId) {
    const saved = await providerById(input.configurationId);
    if (saved.provider !== provider) throw new Error("Enter a new API key after changing providers");
    key = decryptProviderSecret(saved);
  }
  if (!key) throw new Error("Enter an API key before fetching models");
  return { provider, models: await discoverProviderModels(provider, key) };
}

export async function saveAiConfiguration(input: {
  id?: string;
  provider: DieProvider;
  name: string;
  apiKey?: string;
  modelId: string;
  tasks: DieTask[];
  capabilities?: ModelCapability[];
}) {
  const db = getDatabase();
  const providerType = dieProviderSchema.parse(input.provider);
  const name = input.name.trim();
  if (!name) throw new Error("Configuration name is required");
  const existing = input.id ? await providerById(input.id) : null;
  const newKey = input.apiKey?.trim();
  if (!newKey && (!existing || existing.provider !== providerType)) throw new Error("Enter an API key for this provider");
  const apiKey = newKey || decryptProviderSecret(existing!);
  const discovered = await discoverProviderModels(providerType, apiKey);
  const selected = discovered.find((model) => model.id === input.modelId);
  if (!selected) throw new Error("Select a model returned by the provider");
  const tasks = [...new Set(input.tasks.map((task) => dieTaskSchema.parse(task)))];
  const capabilities = selected.capabilities?.length ? selected.capabilities : [...new Set((input.capabilities ?? []).map((value) => modelCapabilitySchema.parse(value)))];
  if (!capabilities.length) throw new Error("Model capability is unknown. Declare its supported capability in the configuration before saving.");
  if (capabilities.includes("embedding") && !["openai", "google", "mistral", "cohere"].includes(providerType)) throw new Error("This provider has no embedding adapter. Choose an embedding model from OpenAI, Google, Mistral, or Cohere.");
  const incompatible = tasks.find((task) => !capabilities.includes(taskCapability(task)));
  if (incompatible) throw new Error(`${incompatible} requires a ${taskCapability(incompatible)} model. Select a compatible model or remove this task.`);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('die-ai-configuration-tasks'))`);
    if (tasks.length > 0) {
      const conflicts = await tx.select({
        task: schema.dieTaskRoutes.task,
        providerId: schema.dieProviders.id,
        providerName: schema.dieProviders.name,
      }).from(schema.dieTaskRoutes)
        .innerJoin(schema.dieModels, eq(schema.dieTaskRoutes.primaryModelId, schema.dieModels.id))
        .innerJoin(schema.dieProviders, eq(schema.dieModels.providerId, schema.dieProviders.id))
        .where(and(inArray(schema.dieTaskRoutes.task, tasks), eq(schema.dieProviders.enabled, true)));
      const conflict = conflicts.find((row) => row.providerId !== existing?.id);
      if (conflict) throw new Error(`${taskLabel(dieTaskSchema.parse(conflict.task))} is already assigned to ${conflict.providerName}. Remove or reassign it there first.`);
    }

    let configurationId = existing?.id;
    if (existing) {
      const keyValues = newKey ? encryptProviderSecret(newKey) : {};
      await tx.update(schema.dieProviders).set({
        name,
        provider: providerType,
        enabled: true,
        ...keyValues,
        lastTestStatus: "connected",
        lastTestedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(schema.dieProviders.id, existing.id));
    } else {
      const [created] = await tx.insert(schema.dieProviders).values({
        name,
        provider: providerType,
        ...encryptProviderSecret(apiKey),
        enabled: true,
        lastTestStatus: "connected",
        lastTestedAt: new Date(),
      }).returning({ id: schema.dieProviders.id });
      configurationId = created.id;
    }
    if (!configurationId) throw new Error("AI configuration could not be saved");

    const existingModels = await tx.select().from(schema.dieModels).where(eq(schema.dieModels.providerId, configurationId));
    let model = existingModels.find((item) => item.modelId === selected.id);
    await tx.update(schema.dieModels).set({ enabled: false, updatedAt: new Date() }).where(eq(schema.dieModels.providerId, configurationId));
    if (model) {
      [model] = await tx.update(schema.dieModels).set({ displayName: selected.label, capabilities, enabled: true, updatedAt: new Date() })
        .where(eq(schema.dieModels.id, model.id)).returning();
    } else {
      [model] = await tx.insert(schema.dieModels).values({
        providerId: configurationId,
        modelId: selected.id,
        displayName: selected.label,
        capabilities,
        enabled: true,
      }).returning();
    }
    if (!model) throw new Error("The selected model could not be saved");

    const configurationModelIds = existingModels.map((item) => item.id).concat(model.id);
    const previousRoutes = configurationModelIds.length > 0
      ? await tx.select().from(schema.dieTaskRoutes).where(inArray(schema.dieTaskRoutes.primaryModelId, configurationModelIds))
      : [];
    const removedTasks = previousRoutes.map((route) => route.task).filter((task) => !tasks.includes(task as DieTask));
    if (removedTasks.length > 0) await tx.delete(schema.dieTaskRoutes).where(inArray(schema.dieTaskRoutes.task, removedTasks));
    for (const task of tasks) {
      await tx.insert(schema.dieTaskRoutes).values({ task, primaryModelId: model.id, fallbackModelId: null }).onConflictDoUpdate({
        target: schema.dieTaskRoutes.task,
        set: { primaryModelId: model.id, fallbackModelId: null, updatedAt: new Date() },
      });
    }
    return { id: configurationId, modelId: model.id };
  });
}

export async function setAiConfigurationEnabled(configurationId: string, enabled: boolean) {
  if (enabled) {
    const rows = await getDatabase().select({ task: schema.dieTaskRoutes.task, capabilities: schema.dieModels.capabilities })
      .from(schema.dieTaskRoutes).innerJoin(schema.dieModels, eq(schema.dieTaskRoutes.primaryModelId, schema.dieModels.id))
      .where(eq(schema.dieModels.providerId, configurationId));
    if (rows.some((row) => !row.capabilities.includes(taskCapability(row.task)))) throw new Error("This configuration has incompatible task assignments. Edit and save a compatible model before enabling it.");
  }
  const [updated] = await getDatabase().update(schema.dieProviders).set({ enabled, updatedAt: new Date() })
    .where(eq(schema.dieProviders.id, configurationId)).returning({ id: schema.dieProviders.id });
  if (!updated) throw new Error("AI configuration was not found");
}

export async function testAiConfiguration(configurationId: string) {
  const db = getDatabase();
  const provider = await providerById(configurationId);
  const [model] = await db.select().from(schema.dieModels)
    .where(and(eq(schema.dieModels.providerId, configurationId), eq(schema.dieModels.enabled, true))).limit(1);
  if (!model) throw new Error("This configuration has no selected model");
  const providerType = dieProviderSchema.parse(provider.provider);
  const apiKey = decryptProviderSecret(provider);
  try {
    const assigned = await db.select({ task: schema.dieTaskRoutes.task }).from(schema.dieTaskRoutes)
      .where(eq(schema.dieTaskRoutes.primaryModelId, model.id));
    if (!model.capabilities.length || assigned.some((route) => !model.capabilities.includes(taskCapability(route.task)))) throw new Error("This model has unknown or incompatible capabilities. Edit its configuration before testing.");
    const embeddingOnly = !model.capabilities.includes("language");
    if (embeddingOnly) {
      await embed({ model: createConfiguredEmbeddingModel({ provider: providerType, modelId: model.modelId, apiKey }), value: "Happy Morse provider connection test" });
    } else {
      await generateText({
        model: createConfiguredLanguageModel({ provider: providerType, modelId: model.modelId, apiKey }),
        prompt: "Reply with the single word OK.",
      });
    }
    await db.update(schema.dieProviders).set({ lastTestedAt: new Date(), lastTestStatus: "connected", updatedAt: new Date() })
      .where(eq(schema.dieProviders.id, configurationId));
    return { connected: true };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : "Provider connection failed";
    const message = rawMessage.replaceAll(apiKey, "[redacted]");
    await db.update(schema.dieProviders).set({ lastTestedAt: new Date(), lastTestStatus: message, updatedAt: new Date() })
      .where(eq(schema.dieProviders.id, configurationId));
    throw new Error(message);
  }
}

async function promptById(promptId: string) {
  const [prompt] = await getDatabase().select().from(schema.diePrompts)
    .where(eq(schema.diePrompts.id, promptId)).limit(1);
  if (!prompt) throw new Error("DIE prompt was not found");
  return prompt;
}

async function nextPromptVersion(promptId: string) {
  const [row] = await getDatabase().select({ value: max(schema.diePromptVersions.version) })
    .from(schema.diePromptVersions).where(eq(schema.diePromptVersions.promptId, promptId));
  return (row?.value ?? 0) + 1;
}

export async function createPromptVersion(input: { promptId: string; content: string; changeNote: string; createdBy?: string }) {
  const db = getDatabase();
  await promptById(input.promptId);
  const version = await nextPromptVersion(input.promptId);
  const [created] = await db.insert(schema.diePromptVersions).values({
    promptId: input.promptId,
    version,
    content: input.content.trim(),
    status: "draft",
    changeNote: input.changeNote.trim() || `Draft version ${version}`,
    createdBy: input.createdBy ?? "owner",
  }).returning();
  await db.update(schema.diePrompts).set({ draftVersionId: created.id, updatedAt: new Date() })
    .where(eq(schema.diePrompts.id, input.promptId));
  return created;
}

export async function savePromptDraft(input: { promptId: string; versionId?: string; content: string; changeNote: string }) {
  const db = getDatabase();
  if (input.versionId) {
    const [version] = await db.select().from(schema.diePromptVersions)
      .where(and(eq(schema.diePromptVersions.id, input.versionId), eq(schema.diePromptVersions.promptId, input.promptId))).limit(1);
    if (version?.status === "draft") {
      const [updated] = await db.update(schema.diePromptVersions).set({
        content: input.content.trim(),
        changeNote: input.changeNote.trim() || version.changeNote,
      }).where(eq(schema.diePromptVersions.id, version.id)).returning();
      return updated;
    }
  }
  return createPromptVersion(input);
}

export async function publishPromptVersion(promptId: string, versionId: string) {
  const db = getDatabase();
  const [version] = await db.select().from(schema.diePromptVersions)
    .where(and(eq(schema.diePromptVersions.id, versionId), eq(schema.diePromptVersions.promptId, promptId))).limit(1);
  if (!version) throw new Error("Prompt version was not found");
  await db.transaction(async (tx) => {
    if (version.status === "draft") {
      await tx.update(schema.diePromptVersions).set({ status: "published", publishedAt: new Date() })
        .where(eq(schema.diePromptVersions.id, version.id));
    }
    await tx.update(schema.diePrompts).set({ productionVersionId: version.id, updatedAt: new Date() })
      .where(eq(schema.diePrompts.id, promptId));
  });
}

export async function rollbackPrompt(promptId: string, versionId: string) {
  const db = getDatabase();
  const [version] = await db.select().from(schema.diePromptVersions)
    .where(and(eq(schema.diePromptVersions.id, versionId), eq(schema.diePromptVersions.promptId, promptId))).limit(1);
  if (!version || version.status !== "published") throw new Error("Only an immutable published version can become production");
  await db.update(schema.diePrompts).set({ productionVersionId: version.id, updatedAt: new Date() })
    .where(eq(schema.diePrompts.id, promptId));
}

export async function savePolicy(key: string, value: boolean | number | string) {
  if (["external_actions.require_human_approval", "matching.verifier_required"].includes(key) && value !== true) {
    throw new Error("This safety policy is enforced and cannot be disabled");
  }
  const [updated] = await getDatabase().update(schema.diePolicies).set({ value, updatedAt: new Date() })
    .where(eq(schema.diePolicies.key, key)).returning({ id: schema.diePolicies.id });
  if (!updated) throw new Error("DIE policy was not found");
}

export async function executePlayground(input: {
  task: string;
  structuredInput: unknown;
  promptVersionId?: string;
  configurationId?: string;
}) {
  const task = dieTaskSchema.parse(input.task);
  const outputSchema = schemaForTask(task) as z.ZodType<unknown> | undefined;
  let modelId: string | undefined;
  if (input.configurationId) {
    const [model] = await getDatabase().select({ id: schema.dieModels.id }).from(schema.dieModels)
      .where(and(eq(schema.dieModels.providerId, input.configurationId), eq(schema.dieModels.enabled, true))).limit(1);
    if (!model) throw new Error("The selected AI configuration has no active model");
    modelId = model.id;
  }
  if (task === "retrieval.embedding") {
    const value = typeof input.structuredInput === "string"
      ? input.structuredInput
      : JSON.stringify(input.structuredInput);
    return executeDieEmbedding({ value, modelId, context: { entityType: "playground", stage: "retrieval.embedding" } });
  }
  return executeDieTask({
    task,
    structuredInput: input.structuredInput,
    outputSchema,
    promptVersionId: input.promptVersionId,
    modelId,
    context: { entityType: "playground" },
  });
}

export function taskLabel(task: DieTask) {
  return task.split(".").map((part) => part.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase())).join(" · ");
}

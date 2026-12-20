import {
  createConfiguredEmbeddingModel,
  createConfiguredLanguageModel,
  embed,
  generateText,
  Output,
  type LanguageModel,
  type SupportedProvider,
} from "@happymorse/ai";
import { getDatabase, schema as databaseSchema } from "@happymorse/database";
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  type DieEntityContext,
  type DieExecution,
  type DiePolicyMap,
  type DieTask,
  dieProviderSchema,
  dieTasks,
  deliveryTicketPlanSchema,
  feedbackAnalysisSchema,
  feedbackExtractionSchema,
  feedbackMatchingSchema,
  matchSchema,
  memoryInterpretationSchema,
  opportunitySynthesisSchema,
  recommendationSchema,
  reconsiderationEvaluationSchema,
  verificationSchema,
} from "./contracts";
import { decryptProviderSecret } from "./crypto";
import { defaultPolicies, defaultPrompts, type DiePolicyKey } from "./defaults";
import { taskCapability, type ModelCapability } from "./contracts";

export class DieEmbeddingError extends Error {
  constructor(public readonly code: "EMBEDDING_NOT_CONFIGURED" | "EMBEDDING_INCOMPATIBLE" | "EMBEDDING_PROVIDER_FAILURE", message: string) {
    super(message);
    this.name = "DieEmbeddingError";
  }
}

type PromptRecord = {
  id: string;
  promptId: string;
  version: number;
  content: string;
};

type ModelRecord = {
  capabilities: ModelCapability[];
  databaseId: string | null;
  provider: SupportedProvider;
  providerName: string;
  modelId: string;
  apiKey: string;
  inputCostPerMillion: number | null;
  outputCostPerMillion: number | null;
  configurationVersion: string;
};

class DieExecutionInProgressError extends Error {
  constructor() {
    super("An identical DIE execution is already in progress and can be retried shortly");
    this.name = "DieExecutionInProgressError";
  }
}

const modelsWithoutStructuredOutput = new Set<string>();

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalValue(item)]));
  }
  return value;
}

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(canonicalValue(value))).digest("hex");
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown DIE execution error";
}

// A provider rejecting one task's schema says nothing about the model's other tasks, so this falls back
// to JSON-text mode for the call without marking the model as lacking structured output.
function structuredOutputSchemaRejected(error: unknown) {
  const value = errorMessage(error).toLowerCase();
  return value.includes("invalid schema for response_format") || value.includes("invalid_json_schema");
}

function structuredOutputUnsupported(error: unknown) {
  const value = errorMessage(error).toLowerCase();
  return value.includes("json_schema") && (value.includes("not supported") || value.includes("unsupported"))
    || value.includes("text.format") && value.includes("not supported")
    || value.includes("structured output") && value.includes("not supported");
}

function parseJsonText(value: string) {
  const trimmed = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    throw new Error("The configured model did not return valid JSON");
  }
}

function confidenceFrom(output: unknown) {
  if (!output || typeof output !== "object") return null;
  const value = (output as Record<string, unknown>).confidence;
  return typeof value === "number" ? value : null;
}

function usageFrom(usage: unknown) {
  const record = usage && typeof usage === "object" ? usage as Record<string, unknown> : {};
  const number = (key: string) => typeof record[key] === "number" ? record[key] as number : null;
  return {
    inputTokens: number("inputTokens"),
    outputTokens: number("outputTokens"),
    totalTokens: number("totalTokens"),
  };
}

function estimatedCost(model: ModelRecord, usage: ReturnType<typeof usageFrom>) {
  if (usage.inputTokens === null && usage.outputTokens === null) return null;
  if (model.inputCostPerMillion === null && model.outputCostPerMillion === null) return null;
  return ((usage.inputTokens ?? 0) / 1_000_000) * (model.inputCostPerMillion ?? 0)
    + ((usage.outputTokens ?? 0) / 1_000_000) * (model.outputCostPerMillion ?? 0);
}

const policyBoundaryPromptUpgradeSnippets: Partial<Record<DieTask, string>> = {
  "feedback.matching": "Return NEEDS_REVIEW when a specific candidate is plausible",
  "feedback_match.verify": "Return PASS only with direct semantic support, FAIL for a different problem, and NEEDS_REVIEW for ambiguity.",
  "opportunity_match.verify": "Return PASS, FAIL, or NEEDS_REVIEW with conflicts.",
  "work_item_match.verify": "otherwise FAIL or NEEDS_REVIEW.",
  "opportunity.synthesis": "Synthesize one opportunity from verified customer evidence.",
  "decision.reconsideration": "Evaluate the product decision reconsideration condition only from supplied evidence.",
};

const teamDocumentTasks = new Set<string>(["artifact.business_case", "artifact.customer_update", "artifact.support_article", "artifact.release_notes", "artifact.sales_talk_track"]);

async function ensurePrompt(task: DieTask): Promise<PromptRecord> {
  const db = getDatabase();
  const definition = defaultPrompts[task];
  await db.insert(databaseSchema.diePrompts).values({
    task,
    name: definition.name,
    description: definition.description,
  }).onConflictDoNothing({ target: databaseSchema.diePrompts.task });

  const [prompt] = await db.select().from(databaseSchema.diePrompts)
    .where(eq(databaseSchema.diePrompts.task, task)).limit(1);
  if (!prompt) throw new Error(`DIE prompt registry could not initialize ${task}`);

  if (!prompt.productionVersionId) {
    const createdRows = await db.insert(databaseSchema.diePromptVersions).values({
      promptId: prompt.id,
      version: 1,
      content: definition.content,
      status: "published",
      changeNote: "Initial DIE prompt",
      createdBy: "system",
      publishedAt: new Date(),
    }).onConflictDoNothing({
      target: [databaseSchema.diePromptVersions.promptId, databaseSchema.diePromptVersions.version],
    }).returning();
    const [version] = createdRows.length > 0
      ? createdRows
      : await db.select().from(databaseSchema.diePromptVersions)
        .where(and(eq(databaseSchema.diePromptVersions.promptId, prompt.id), eq(databaseSchema.diePromptVersions.version, 1))).limit(1);
    if (!version) throw new Error(`DIE prompt version could not initialize ${task}`);
    await db.update(databaseSchema.diePrompts).set({
      productionVersionId: version.id,
      draftVersionId: version.id,
      updatedAt: new Date(),
    }).where(eq(databaseSchema.diePrompts.id, prompt.id));
    return { id: version.id, promptId: prompt.id, version: version.version, content: version.content };
  }

  let [version] = await db.select().from(databaseSchema.diePromptVersions)
    .where(eq(databaseSchema.diePromptVersions.id, prompt.productionVersionId)).limit(1);
  if (!version) throw new Error(`Production prompt is missing for ${task}`);
  const legacyPolicyPrompt = policyBoundaryPromptUpgradeSnippets[task];
  const shouldUpgradeSystemPrompt = version.createdBy === "system" && (
    (task === "feedback.analysis" && version.content.includes("Create an opportunity draft only for a feedback-to-feedback match"))
    || Boolean(legacyPolicyPrompt && version.content.includes(legacyPolicyPrompt))
  );
  if (shouldUpgradeSystemPrompt) {
    const versions = await db.select({ version: databaseSchema.diePromptVersions.version })
      .from(databaseSchema.diePromptVersions)
      .where(eq(databaseSchema.diePromptVersions.promptId, prompt.id));
    const nextVersion = Math.max(0, ...versions.map((item) => item.version)) + 1;
    const [upgraded] = await db.insert(databaseSchema.diePromptVersions).values({
      promptId: prompt.id,
      version: nextVersion,
      content: definition.content,
      status: "published",
      changeNote: task === "feedback.analysis"
        ? "Cost-optimized single-pass feedback analysis"
        : "Separate intelligence output from deterministic policy decisions",
      createdBy: "system",
      publishedAt: new Date(),
    }).returning();
    if (!upgraded) throw new Error("The cost-optimized feedback analysis prompt could not be published");
    version = upgraded;
    await db.update(databaseSchema.diePrompts).set({
      name: definition.name,
      description: definition.description,
      productionVersionId: version.id,
      draftVersionId: version.id,
      updatedAt: new Date(),
    }).where(eq(databaseSchema.diePrompts.id, prompt.id));
  }
  return { id: version.id, promptId: prompt.id, version: version.version, content: version.content };
}

async function loadPrompt(task: DieTask, versionId?: string): Promise<PromptRecord> {
  const production = await ensurePrompt(task);
  if (!versionId) return production;
  const db = getDatabase();
  const [version] = await db.select({
    id: databaseSchema.diePromptVersions.id,
    promptId: databaseSchema.diePromptVersions.promptId,
    version: databaseSchema.diePromptVersions.version,
    content: databaseSchema.diePromptVersions.content,
    task: databaseSchema.diePrompts.task,
  }).from(databaseSchema.diePromptVersions)
    .innerJoin(databaseSchema.diePrompts, eq(databaseSchema.diePromptVersions.promptId, databaseSchema.diePrompts.id))
    .where(and(eq(databaseSchema.diePromptVersions.id, versionId), eq(databaseSchema.diePrompts.task, task))).limit(1);
  if (!version) throw new Error("The selected prompt version does not belong to this DIE task");
  return version;
}

const policyGlobal = globalThis as typeof globalThis & { happymorseDiePoliciesSeeded?: Promise<void> };

function seedDefaultPolicies() {
  // Defaults only need inserting once per process; later reads must not write on every pipeline stage.
  policyGlobal.happymorseDiePoliciesSeeded ??= getDatabase().insert(databaseSchema.diePolicies)
    .values(defaultPolicies.map((policy) => ({ ...policy })))
    .onConflictDoNothing({ target: databaseSchema.diePolicies.key })
    .then(() => undefined)
    .catch((error: unknown) => {
      policyGlobal.happymorseDiePoliciesSeeded = undefined;
      throw error;
    });
  return policyGlobal.happymorseDiePoliciesSeeded;
}

// Every policy default lives in defaults.ts. Layering it underneath the stored rows means the loaded
// object always carries a value for every configured key, so no consumer needs a copy of a product
// default. Stored rows still win, which is how an admin override takes effect.
const defaultPolicyValues = new Map(defaultPolicies.map((policy) => [policy.key, policy.value]));

export async function loadPolicies(): Promise<DiePolicyMap> {
  const db = getDatabase();
  await seedDefaultPolicies();
  const rows = await db.select().from(databaseSchema.diePolicies);
  return {
    ...Object.fromEntries(defaultPolicyValues),
    ...Object.fromEntries(rows.map((policy) => [policy.key, policy.value])),
    "matching.verifier_required": true,
    "external_actions.require_human_approval": true,
  };
}

// Reads a boolean policy from a loaded map, with the same rule: an unstored key or an override of the
// wrong type falls back to the central definition, and an unregistered key is a programming error.
export function policyBoolean(policies: DiePolicyMap, key: DiePolicyKey): boolean {
  const stored = policies[key];
  if (typeof stored === "boolean") return stored;
  const fallback = defaultPolicyValues.get(key);
  if (typeof fallback === "boolean") return fallback;
  throw new Error(`Policy "${key}" has no boolean value and no boolean default`);
}

// Reads a numeric policy from a loaded map. A key an admin has never stored, or an override that is not
// a number, falls back to the central definition — never to a number written at the call site.
export function policyNumber(policies: DiePolicyMap, key: DiePolicyKey): number {
  const stored = Number(policies[key]);
  if (Number.isFinite(stored)) return stored;
  const fallback = Number(defaultPolicyValues.get(key));
  if (Number.isFinite(fallback)) return fallback;
  throw new Error(`Policy "${key}" has no numeric value and no numeric default`);
}

async function configuredModel(modelId: string): Promise<ModelRecord> {
  const db = getDatabase();
  const [row] = await db.select({
    databaseId: databaseSchema.dieModels.id,
    modelId: databaseSchema.dieModels.modelId,
    capabilities: databaseSchema.dieModels.capabilities,
    enabled: databaseSchema.dieModels.enabled,
    inputCostPerMillion: databaseSchema.dieModels.inputCostPerMillion,
    outputCostPerMillion: databaseSchema.dieModels.outputCostPerMillion,
    provider: databaseSchema.dieProviders.provider,
    providerName: databaseSchema.dieProviders.name,
    providerEnabled: databaseSchema.dieProviders.enabled,
    encryptedApiKey: databaseSchema.dieProviders.encryptedApiKey,
    encryptionIv: databaseSchema.dieProviders.encryptionIv,
    encryptionTag: databaseSchema.dieProviders.encryptionTag,
    modelUpdatedAt: databaseSchema.dieModels.updatedAt,
  }).from(databaseSchema.dieModels)
    .innerJoin(databaseSchema.dieProviders, eq(databaseSchema.dieModels.providerId, databaseSchema.dieProviders.id))
    .where(eq(databaseSchema.dieModels.id, modelId)).limit(1);
  if (!row || !row.enabled || !row.providerEnabled) throw new Error("The selected DIE model or provider is disabled");
  return {
    databaseId: row.databaseId,
    provider: dieProviderSchema.parse(row.provider),
    providerName: row.providerName,
    modelId: row.modelId,
    capabilities: row.capabilities,
    apiKey: decryptProviderSecret(row),
    inputCostPerMillion: row.inputCostPerMillion,
    outputCostPerMillion: row.outputCostPerMillion,
    configurationVersion: row.modelUpdatedAt.toISOString(),
  };
}

async function modelsForTask(task: DieTask, overrideModelId?: string) {
  const compatible = (model: ModelRecord) => {
    if (!model.capabilities.includes(taskCapability(task)) || (task === "retrieval.embedding" && !["openai", "google", "mistral", "cohere"].includes(model.provider))) {
      const message = `${model.modelId} is not configured for ${taskCapability(task)} tasks. Edit its DIE model configuration and assign a compatible model to ${task}.`;
      if (task === "retrieval.embedding") throw new DieEmbeddingError("EMBEDDING_INCOMPATIBLE", message);
      throw new Error(message);
    }
    return model;
  };
  if (overrideModelId) {
    let model: ModelRecord;
    try { model = await configuredModel(overrideModelId); }
    catch (error) {
      if (task === "retrieval.embedding") throw new DieEmbeddingError("EMBEDDING_NOT_CONFIGURED", "The selected embedding configuration is unavailable or disabled.");
      throw error;
    }
    return [compatible(model)];
  }
  const db = getDatabase();
  const legacyTasks = task === "feedback.analysis"
    ? ["feedback.relevance", "feedback.problem_extraction"]
    : task === "feedback.matching"
      ? ["opportunity.match", "feedback.related_match"]
      // Extraction uses the analysis model until a dedicated model is assigned in DIE Console.
      : task === "feedback.extraction" ? ["feedback.analysis"]
        // Ticket planning uses the PRD model until a dedicated model is assigned in DIE Console.
        : task === "delivery.ticket_plan" ? ["artifact.prd", "opportunity.synthesis"]
          // Documents for other teams use the PRD model until a dedicated model is assigned in DIE Console,
          // so they work on every install without extra setup.
          : teamDocumentTasks.has(task) ? ["artifact.prd", "artifact.opportunity_brief"] : [];
  let [route] = await db.select().from(databaseSchema.dieTaskRoutes)
    .where(eq(databaseSchema.dieTaskRoutes.task, task)).limit(1);
  for (const legacyTask of legacyTasks) {
    if (route?.primaryModelId) break;
    [route] = await db.select().from(databaseSchema.dieTaskRoutes)
      .where(eq(databaseSchema.dieTaskRoutes.task, legacyTask)).limit(1);
  }
  if (!route?.primaryModelId) {
    if (task === "retrieval.embedding") throw new DieEmbeddingError("EMBEDDING_NOT_CONFIGURED", "No active embedding configuration. Assign an embedding model to retrieval.embedding in DIE Models.");
    throw new Error(`No active AI configuration is assigned to ${task}`);
  }
  const models: ModelRecord[] = [];
  let configurationError: unknown;
  for (const id of [route.primaryModelId]) {
    if (!id || (models.length > 0 && models.some((model) => model.databaseId === id))) continue;
    try {
      models.push(compatible(await configuredModel(id)));
    } catch (error) {
      configurationError = error;
    }
  }
  if (models.length === 0) {
    if (task === "retrieval.embedding" && !(configurationError instanceof DieEmbeddingError)) throw new DieEmbeddingError("EMBEDDING_NOT_CONFIGURED", "The assigned embedding configuration is unavailable or disabled. Check DIE Models.");
    throw configurationError instanceof Error ? configurationError : new Error(`No enabled model is routed for ${task}`);
  }
  return models;
}

type RunIdentity = {
  inputHash: string;
  policyHash: string;
  executionKey: string;
};

function runIdentity(input: {
  task: DieTask;
  structuredInput: unknown;
  prompt: PromptRecord;
  model: ModelRecord;
  context?: DieEntityContext;
  policies?: DiePolicyMap;
  outputSchema?: unknown;
}): RunIdentity {
  const inputHash = fingerprint(input.structuredInput);
  const policyHash = fingerprint(input.policies ?? {});
  return {
    inputHash,
    policyHash,
    executionKey: fingerprint({
      task: input.task,
      organizationId: input.context?.organizationId ?? null,
      entityType: input.context?.entityType ?? null,
      entityId: input.context?.entityId ?? null,
      inputHash,
      promptVersionId: input.prompt.id,
      promptVersion: input.prompt.version,
      modelId: input.model.databaseId,
      modelName: input.model.modelId,
      provider: input.model.provider,
      modelConfigurationVersion: input.model.configurationVersion,
      policyHash,
      outputSchemaHash: input.outputSchema ? fingerprint(input.outputSchema) : null,
    }),
  };
}

async function workflowCancelled(workflowId?: string) {
  if (!workflowId) return false;
  const [workflow] = await getDatabase().select({ status: databaseSchema.feedbackPipelineRuns.status })
    .from(databaseSchema.feedbackPipelineRuns).where(eq(databaseSchema.feedbackPipelineRuns.id, workflowId)).limit(1);
  return workflow?.status === "cancelled";
}

async function providerExecutionRequest<T>(_model: ModelRecord, workflowId: string | undefined, request: () => Promise<T>) {
  if (await workflowCancelled(workflowId)) throw new Error("This feedback pipeline was cancelled");
  return request();
}

async function insertRun(input: {
  task: DieTask;
  status: "processing" | "reused";
  prompt: PromptRecord;
  model: ModelRecord;
  context?: DieEntityContext;
  structuredInput: unknown;
  identity: RunIdentity;
  executionKey: string | null;
  executionKind: "executed" | "retried" | "reused";
  attemptNumber: number;
  structuredOutput?: unknown;
  reusedFromRunId?: string;
}) {
  const [run] = await getDatabase().insert(databaseSchema.dieRuns).values({
    task: input.task,
    status: input.status,
    promptVersionId: input.prompt.id,
    promptVersion: input.prompt.version,
    modelId: input.model.databaseId,
    modelName: input.model.modelId,
    providerName: input.model.providerName,
    organizationId: input.context?.organizationId,
    entityType: input.context?.entityType,
    entityId: input.context?.entityId,
    workflowId: input.context?.workflowId,
    stage: input.context?.stage,
    inputHash: input.identity.inputHash,
    policyHash: input.identity.policyHash,
    executionKey: input.executionKey,
    modelConfigurationVersion: input.model.configurationVersion,
    executionKind: input.executionKind,
    attemptNumber: input.attemptNumber,
    reusedFromRunId: input.reusedFromRunId,
    structuredInput: jsonValue(input.structuredInput),
    structuredOutput: input.structuredOutput === undefined ? null : jsonValue(input.structuredOutput),
    latencyMs: 0,
    inputTokens: input.status === "reused" ? 0 : null,
    outputTokens: input.status === "reused" ? 0 : null,
    totalTokens: input.status === "reused" ? 0 : null,
    estimatedCost: input.status === "reused" ? 0 : null,
    completedAt: input.status === "reused" ? new Date() : null,
  }).onConflictDoNothing().returning();
  return run;
}

async function claimRun(input: {
  task: DieTask;
  prompt: PromptRecord;
  model: ModelRecord;
  context?: DieEntityContext;
  structuredInput: unknown;
  policies?: DiePolicyMap;
  outputSchema?: unknown;
  allowReuse: boolean;
}) {
  const db = getDatabase();
  const identity = runIdentity(input);
  if (input.allowReuse) {
    const [succeeded] = await db.select().from(databaseSchema.dieRuns).where(and(
      eq(databaseSchema.dieRuns.executionKey, identity.executionKey),
      eq(databaseSchema.dieRuns.status, "succeeded"),
    )).orderBy(desc(databaseSchema.dieRuns.createdAt)).limit(1);
    if (succeeded) {
      let audit: typeof succeeded | undefined;
      try {
        audit = await insertRun({ ...input, identity, executionKey: identity.executionKey, status: "reused", executionKind: "reused", attemptNumber: succeeded.attemptNumber, structuredOutput: succeeded.structuredOutput, reusedFromRunId: succeeded.id });
      } catch {
        // The successful output remains reusable even if its zero-cost audit row cannot be added.
      }
      return { kind: "reused" as const, run: audit ?? succeeded, source: succeeded, identity };
    }
  }
  const previous = input.allowReuse
    ? await db.select({ attemptNumber: databaseSchema.dieRuns.attemptNumber }).from(databaseSchema.dieRuns)
      .where(eq(databaseSchema.dieRuns.executionKey, identity.executionKey))
    : [];
  const attemptNumber = Math.max(0, ...previous.map((row) => row.attemptNumber)) + 1;
  const claimed = await insertRun({
    ...input,
    identity,
    executionKey: input.allowReuse ? identity.executionKey : null,
    status: "processing",
    executionKind: attemptNumber > 1 ? "retried" : "executed",
    attemptNumber,
  });
  if (!claimed) {
    const [active] = await db.select({ id: databaseSchema.dieRuns.id, createdAt: databaseSchema.dieRuns.createdAt })
      .from(databaseSchema.dieRuns).where(and(
        eq(databaseSchema.dieRuns.executionKey, identity.executionKey),
        eq(databaseSchema.dieRuns.status, "processing"),
      )).limit(1);
    if (active && Date.now() - active.createdAt.getTime() > 15 * 60_000) {
      await db.update(databaseSchema.dieRuns).set({
        status: "failed",
        error: "Execution claim expired before completion",
        completedAt: new Date(),
      }).where(and(eq(databaseSchema.dieRuns.id, active.id), eq(databaseSchema.dieRuns.status, "processing")));
      const reclaimed = await insertRun({
        ...input,
        identity,
        executionKey: identity.executionKey,
        status: "processing",
        executionKind: "retried",
        attemptNumber: attemptNumber + 1,
      });
      if (reclaimed) return { kind: "claimed" as const, run: reclaimed, identity };
    }
    throw new DieExecutionInProgressError();
  }
  return { kind: "claimed" as const, run: claimed, identity };
}

async function finishRun(runId: string, input: {
  status: "succeeded" | "failed" | "cancelled";
  model: ModelRecord;
  workflowId?: string;
  structuredOutput?: unknown;
  latencyMs: number;
  usage?: ReturnType<typeof usageFrom>;
  confidence?: number | null;
  error?: string;
}) {
  const usage = input.usage ?? { inputTokens: null, outputTokens: null, totalTokens: null };
  const values = (status: "succeeded" | "failed" | "cancelled") => ({
    status,
    structuredOutput: input.structuredOutput === undefined ? null : jsonValue(input.structuredOutput),
    confidence: input.confidence ?? null,
    latencyMs: input.latencyMs,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    estimatedCost: estimatedCost(input.model, usage),
    error: status === "cancelled" ? "Pipeline cancelled before the result was persisted" : input.error,
    completedAt: new Date(),
  });
  const db = getDatabase();
  if (input.status === "succeeded" && input.workflowId) {
    return db.transaction(async (tx) => {
      const [workflow] = await tx.select({ status: databaseSchema.feedbackPipelineRuns.status })
        .from(databaseSchema.feedbackPipelineRuns).where(eq(databaseSchema.feedbackPipelineRuns.id, input.workflowId!)).for("update").limit(1);
      const finalStatus = workflow?.status === "cancelled" ? "cancelled" as const : "succeeded" as const;
      const [run] = await tx.update(databaseSchema.dieRuns).set(values(finalStatus))
        .where(eq(databaseSchema.dieRuns.id, runId)).returning();
      return run;
    });
  }
  const [run] = await db.update(databaseSchema.dieRuns).set(values(input.status))
    .where(eq(databaseSchema.dieRuns.id, runId)).returning();
  return run;
}

async function executeWithModel<T>(input: {
  task: DieTask;
  structuredInput: unknown;
  prompt: PromptRecord;
  model: ModelRecord;
  outputSchema?: z.ZodType<T>;
  context?: DieEntityContext;
  policies: DiePolicyMap;
  identityPolicy?: unknown;
  allowReuse: boolean;
}) {
  const startedAt = Date.now();
  if (await workflowCancelled(input.context?.workflowId)) throw new Error("This feedback pipeline was cancelled");
  const claim = await claimRun({
    ...input,
    outputSchema: input.outputSchema ? z.toJSONSchema(input.outputSchema) : null,
    policies: input.identityPolicy === undefined ? {} : { effective: fingerprint(input.identityPolicy) },
  });
  if (claim.kind === "reused") {
    if (await workflowCancelled(input.context?.workflowId)) throw new Error("This feedback pipeline was cancelled");
    const output = input.outputSchema
      ? input.outputSchema.parse(claim.source.structuredOutput)
      : claim.source.structuredOutput as T;
    return {
      output,
      usage: { inputTokens: null, outputTokens: null, totalTokens: null },
      latencyMs: 0,
      run: claim.run,
      reused: true,
      reusedFromRunId: claim.source.id,
      identity: claim.identity,
    };
  }
  try {
    const model: LanguageModel = createConfiguredLanguageModel(input.model);
    const outputSchema = input.outputSchema;
    if (outputSchema) {
      const capabilityKey = `${input.model.provider}:${input.model.modelId}`;
      const fallbackSystem = `${input.prompt.content}\nReturn only one valid JSON object matching this JSON Schema: ${JSON.stringify(z.toJSONSchema(outputSchema))}. The top-level value must be an object and must never be null. Do not use Markdown fences or include commentary.`;
      let output: T;
      let usageValue: unknown;
      if (!modelsWithoutStructuredOutput.has(capabilityKey)) {
        try {
          const result = await providerExecutionRequest(input.model, input.context?.workflowId, () => generateText({
            model,
            system: input.prompt.content,
            prompt: JSON.stringify(input.structuredInput),
            output: Output.object({ schema: outputSchema, name: input.task.replaceAll(".", "_") }),
            maxRetries: 0,
          }));
          output = outputSchema.parse(result.output);
          usageValue = result.usage;
        } catch (error) {
          const schemaRejected = structuredOutputSchemaRejected(error);
          if (!schemaRejected && !structuredOutputUnsupported(error)) throw error;
          if (!schemaRejected) modelsWithoutStructuredOutput.add(capabilityKey);
          const fallback = await providerExecutionRequest(input.model, input.context?.workflowId, () => generateText({
            model,
            system: fallbackSystem,
            prompt: JSON.stringify(input.structuredInput),
            maxRetries: 0,
          }));
          output = outputSchema.parse(parseJsonText(fallback.text));
          usageValue = fallback.usage;
        }
      } else {
        const fallback = await providerExecutionRequest(input.model, input.context?.workflowId, () => generateText({
          model,
          system: fallbackSystem,
          prompt: JSON.stringify(input.structuredInput),
          maxRetries: 0,
        }));
        output = outputSchema.parse(parseJsonText(fallback.text));
        usageValue = fallback.usage;
      }
      const usage = usageFrom(usageValue);
      const latencyMs = Date.now() - startedAt;
      if (await workflowCancelled(input.context?.workflowId)) {
        await finishRun(claim.run.id, {
          status: "cancelled",
          model: input.model,
          latencyMs,
          usage,
          structuredOutput: output,
          confidence: confidenceFrom(output),
          error: "Pipeline cancelled before the result was applied",
        });
        throw new Error("This feedback pipeline was cancelled");
      }
      const run = await finishRun(claim.run.id, {
        status: "succeeded",
        model: input.model,
        workflowId: input.context?.workflowId,
        structuredOutput: output,
        latencyMs,
        usage,
        confidence: confidenceFrom(output),
      });
      if (run.status === "cancelled") throw new Error("This feedback pipeline was cancelled");
      return { output, usage, latencyMs, run, reused: false, reusedFromRunId: null, identity: claim.identity };
    }

    const result = await providerExecutionRequest(input.model, input.context?.workflowId, () => generateText({
      model,
      system: input.prompt.content,
      prompt: JSON.stringify(input.structuredInput),
      maxRetries: 0,
    }));
    const output = result.text as T;
    const usage = usageFrom(result.usage);
    const latencyMs = Date.now() - startedAt;
    if (await workflowCancelled(input.context?.workflowId)) {
      await finishRun(claim.run.id, {
        status: "cancelled",
        model: input.model,
        latencyMs,
        usage,
        structuredOutput: output,
        error: "Pipeline cancelled before the result was applied",
      });
      throw new Error("This feedback pipeline was cancelled");
    }
    const run = await finishRun(claim.run.id, {
      status: "succeeded",
      model: input.model,
      workflowId: input.context?.workflowId,
      structuredOutput: output,
      latencyMs,
      usage,
    });
    if (run.status === "cancelled") throw new Error("This feedback pipeline was cancelled");
    return { output, usage, latencyMs, run, reused: false, reusedFromRunId: null, identity: claim.identity };
  } catch (error) {
    const safeError = errorMessage(error).replaceAll(input.model.apiKey, "[redacted]");
    const [current] = await getDatabase().select({ status: databaseSchema.dieRuns.status }).from(databaseSchema.dieRuns)
      .where(eq(databaseSchema.dieRuns.id, claim.run.id)).limit(1);
    if (current?.status === "processing") await finishRun(claim.run.id, {
      status: await workflowCancelled(input.context?.workflowId) ? "cancelled" : "failed",
      model: input.model,
      latencyMs: Date.now() - startedAt,
      error: safeError,
    });
    throw new Error(safeError);
  }
}

export async function executeDieTask<T = string>(input: {
  task: DieTask;
  structuredInput: unknown;
  outputSchema?: z.ZodType<T>;
  context?: DieEntityContext;
  promptVersionId?: string;
  modelId?: string;
  identityPolicy?: unknown;
}): Promise<DieExecution<T>> {
  const [prompt, policies, models] = await Promise.all([
    loadPrompt(input.task, input.promptVersionId),
    loadPolicies(),
    modelsForTask(input.task, input.modelId),
  ]);

  let lastError: unknown;
  for (const model of models) {
    try {
      const result = await executeWithModel({ ...input, prompt, model, policies, allowReuse: true });
      return {
        runId: result.run.id,
        output: result.output,
        task: input.task,
        model: model.modelId,
        provider: model.providerName,
        promptVersion: prompt.version,
        confidence: confidenceFrom(result.output),
        latencyMs: result.latencyMs,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
        estimatedCost: result.reused ? 0 : result.run.estimatedCost,
        policies,
        reused: result.reused,
        reusedFromRunId: result.reusedFromRunId,
        executionKind: result.reused ? "reused" : result.run.executionKind as "executed" | "retried",
        inputHash: result.identity.inputHash,
      };
    } catch (error) {
      if (error instanceof DieExecutionInProgressError) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("All DIE model routes failed");
}

export function runReconsiderationEvaluation(structuredInput: unknown, context: DieEntityContext, identityPolicy?: unknown) {
  return executeDieTask({
    task: "decision.reconsideration",
    structuredInput,
    outputSchema: reconsiderationEvaluationSchema,
    context,
    identityPolicy,
  });
}

export function runArtifactGeneration(task: Extract<DieTask, `artifact.${string}`>, structuredInput: unknown, context: DieEntityContext) {
  return executeDieTask<string>({ task, structuredInput, context });
}

export function schemaForTask(task: DieTask) {
  if (task === "feedback.analysis") return feedbackAnalysisSchema;
  if (task === "feedback.extraction") return feedbackExtractionSchema;
  if (task === "delivery.ticket_plan") return deliveryTicketPlanSchema;
  if (task === "feedback.matching") return feedbackMatchingSchema;
  if (["feature.match", "work_item.match"].includes(task)) return matchSchema;
  if (task === "product_memory.interpretation") return memoryInterpretationSchema;
  if (["feedback_match.verify", "opportunity_match.verify", "work_item_match.verify"].includes(task)) return verificationSchema;
  if (task === "opportunity.synthesis") return opportunitySynthesisSchema;
  if (task === "opportunity.recommendation") return recommendationSchema;
  if (task === "decision.reconsideration") return reconsiderationEvaluationSchema;
  return undefined;
}

export async function executeDieEmbedding(input: {
  value: string;
  context: DieEntityContext;
  modelId?: string;
}): Promise<{ runId: string; embedding: number[]; model: string; provider: string; inputTokens: number | null; latencyMs: number; reused: boolean; reusedFromRunId: string | null; executionKind: "executed" | "retried" | "reused"; inputHash: string }> {
  const task: DieTask = "retrieval.embedding";
  const [prompt, model] = await Promise.all([ensurePrompt(task), modelsForTask(task, input.modelId).then((models) => {
    const selected = models[0];
    if (!selected) throw new Error(`No enabled model is routed for ${task}`);
    return selected;
  })]);
  const startedAt = Date.now();
  if (await workflowCancelled(input.context.workflowId)) throw new DieEmbeddingError("EMBEDDING_PROVIDER_FAILURE", "Embedding was cancelled with its feedback pipeline.");
  const claim = await claimRun({
    task,
    structuredInput: input.value,
    prompt,
    model,
    context: input.context,
    policies: {},
    allowReuse: true,
  });
  if (claim.kind === "reused") {
    if (await workflowCancelled(input.context.workflowId)) throw new DieEmbeddingError("EMBEDDING_PROVIDER_FAILURE", "Embedding was cancelled with its feedback pipeline.");
    const stored = claim.source.structuredOutput && typeof claim.source.structuredOutput === "object"
      ? claim.source.structuredOutput as Record<string, unknown>
      : {};
    const embedding = Array.isArray(stored.embedding) && stored.embedding.every((value) => typeof value === "number")
      ? stored.embedding as number[]
      : null;
    if (!embedding) throw new DieEmbeddingError("EMBEDDING_PROVIDER_FAILURE", "The persisted embedding result is unavailable for reuse.");
    return { runId: claim.run.id, embedding, model: model.modelId, provider: model.providerName, inputTokens: null, latencyMs: 0, reused: true, reusedFromRunId: claim.source.id, executionKind: "reused", inputHash: claim.identity.inputHash };
  }
  try {
    const result = await providerExecutionRequest(model, input.context.workflowId, () => embed({
      model: createConfiguredEmbeddingModel(model),
      value: input.value,
      maxRetries: 0,
    }));
    if (!result.embedding.length || result.embedding.some((value) => !Number.isFinite(value))) throw new Error("The provider returned an empty or invalid embedding.");
    const latencyMs = Date.now() - startedAt;
    const inputTokens = result.usage?.tokens ?? null;
    if (await workflowCancelled(input.context.workflowId)) {
      await finishRun(claim.run.id, {
        status: "cancelled",
        model,
        latencyMs,
        usage: { inputTokens, outputTokens: null, totalTokens: inputTokens },
        structuredOutput: { dimensions: result.embedding.length, embedding: result.embedding },
        error: "Pipeline cancelled before the embedding was applied",
      });
      throw new Error("This feedback pipeline was cancelled");
    }
    const run = await finishRun(claim.run.id, {
      status: "succeeded",
      model,
      workflowId: input.context.workflowId,
      structuredOutput: { dimensions: result.embedding.length, embedding: result.embedding },
      latencyMs,
      usage: { inputTokens, outputTokens: null, totalTokens: inputTokens },
    });
    if (run.status === "cancelled") throw new Error("This feedback pipeline was cancelled");
    return { runId: run.id, embedding: result.embedding, model: model.modelId, provider: model.providerName, inputTokens, latencyMs, reused: false, reusedFromRunId: null, executionKind: run.executionKind as "executed" | "retried", inputHash: claim.identity.inputHash };
  } catch (error) {
    const safeError = errorMessage(error).replaceAll(model.apiKey, "[redacted]");
    const [current] = await getDatabase().select({ status: databaseSchema.dieRuns.status }).from(databaseSchema.dieRuns)
      .where(eq(databaseSchema.dieRuns.id, claim.run.id)).limit(1);
    if (current?.status === "processing") await finishRun(claim.run.id, {
      status: await workflowCancelled(input.context.workflowId) ? "cancelled" : "failed",
      model,
      latencyMs: Date.now() - startedAt,
      error: safeError,
    });
    throw new DieEmbeddingError("EMBEDDING_PROVIDER_FAILURE", `Embedding provider failed: ${safeError}`);
  }
}

export async function initializeDieRegistry() {
  await Promise.all(dieTasks.map((task) => ensurePrompt(task)));
  await loadPolicies();
}

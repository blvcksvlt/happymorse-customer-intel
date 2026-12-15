import {
  createPromptVersion,
  discoverConfigurationModels,
  executePlayground,
  getDieAdminSnapshot,
  publishPromptVersion,
  rollbackPrompt,
  saveAiConfiguration,
  savePolicy,
  savePromptDraft,
  setAiConfigurationEnabled,
  testAiConfiguration,
} from "@happymorse/die/admin";
import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { recordSecurityAuditEvent, requestSource } from "@happymorse/database/security";
import { withAdminDatabase } from "@happymorse/database";
import { dieProviderSchema, dieTaskSchema, modelCapabilitySchema } from "@happymorse/die/contracts";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save-prompt-draft"), promptId: z.string().uuid(), versionId: z.string().uuid().optional(), content: z.string().min(1), changeNote: z.string() }),
  z.object({ action: z.literal("new-prompt-version"), promptId: z.string().uuid(), content: z.string().min(1), changeNote: z.string() }),
  z.object({ action: z.literal("publish-prompt"), promptId: z.string().uuid(), versionId: z.string().uuid() }),
  z.object({ action: z.literal("rollback-prompt"), promptId: z.string().uuid(), versionId: z.string().uuid() }),
  z.object({ action: z.literal("discover-configuration-models"), configurationId: z.string().uuid().optional(), provider: dieProviderSchema, apiKey: z.string().optional() }),
  z.object({ action: z.literal("save-ai-configuration"), id: z.string().uuid().optional(), name: z.string().min(1), provider: dieProviderSchema, apiKey: z.string().optional(), modelId: z.string().min(1), tasks: z.array(dieTaskSchema), capabilities: z.array(modelCapabilitySchema).optional() }),
  z.object({ action: z.literal("set-ai-configuration-enabled"), configurationId: z.string().uuid(), enabled: z.boolean() }),
  z.object({ action: z.literal("test-ai-configuration"), configurationId: z.string().uuid() }),
  z.object({ action: z.literal("save-policy"), key: z.string().min(1), value: z.union([z.boolean(), z.number(), z.string()]) }),
  z.object({ action: z.literal("playground"), task: dieTaskSchema, structuredInput: z.unknown(), promptVersionId: z.string().uuid().optional(), configurationId: z.string().uuid().optional() }),
]);

async function authorized() {
  const store = await cookies();
  return validateOwnerSession(store.get(dieSessionCookie)?.value);
}

function failure(error: unknown, status = 400) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "DIE Console request failed" }, { status });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (process.env.DIE_PUBLIC_APP_URL) {
    try { return origin === new URL(process.env.DIE_PUBLIC_APP_URL).origin; } catch { return false; }
  }
  return process.env.NODE_ENV !== "production" && origin === new URL(request.url).origin;
}

export async function GET() {
  try {
    if (!await authorized()) return failure(new Error("Owner authentication required"), 401);
    return withAdminDatabase(async () => NextResponse.json(await getDieAdminSnapshot()));
  } catch (error) {
    return failure(error, 500);
  }
}

export async function POST(request: Request) {
  let auditAction = "unknown";
  try {
    if (!await authorized()) return failure(new Error("Owner authentication required"), 401);
    if (!sameOrigin(request)) return failure(new Error("Cross-origin request rejected"), 403);
    return withAdminDatabase(async () => {
    const action = actionSchema.parse(await request.json());
    auditAction = action.action;
    switch (action.action) {
      case "save-prompt-draft": {
        const result = await savePromptDraft(action);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "prompt", targetId: action.promptId, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
      case "new-prompt-version": {
        const result = await createPromptVersion(action);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "prompt", targetId: action.promptId, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
      case "publish-prompt": await publishPromptVersion(action.promptId, action.versionId); break;
      case "rollback-prompt": await rollbackPrompt(action.promptId, action.versionId); break;
      case "discover-configuration-models": {
        const result = await discoverConfigurationModels(action);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "ai_configuration", targetId: action.configurationId ?? null, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
      case "save-ai-configuration": {
        const result = await saveAiConfiguration(action);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "ai_configuration", targetId: action.id ?? null, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
      case "set-ai-configuration-enabled": await setAiConfigurationEnabled(action.configurationId, action.enabled); break;
      case "test-ai-configuration": {
        const result = await testAiConfiguration(action.configurationId);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "ai_configuration", targetId: action.configurationId, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
      case "save-policy": await savePolicy(action.key, action.value); break;
      case "playground": {
        const result = await executePlayground(action);
        await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, targetType: "die_task", targetId: action.task, outcome: "success", source: requestSource(request) });
        return NextResponse.json(result);
      }
    }
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, outcome: "success", source: requestSource(request) });
    return NextResponse.json({ ok: true });
    });
  } catch (error) {
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `die.${auditAction}`, outcome: "failure", source: requestSource(request), metadata: { error: error instanceof z.ZodError ? "invalid_input" : "operation_failed" } }).catch(() => undefined);
    return failure(error, error instanceof z.ZodError ? 400 : 500);
  }
}

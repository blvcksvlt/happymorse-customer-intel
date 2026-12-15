import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { getDatabase } from "./client";
import { securityAuditEvents, securityRateLimits } from "./schema";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function requestSource(request: Request) {
  const configured = process.env.REQUEST_IP_HEADER;
  const header = configured === "cf-connecting-ip" || configured === "fly-client-ip" || configured === "x-real-ip"
    ? request.headers.get(configured)?.trim()
    : configured === "x-forwarded-for"
      ? request.headers.get(configured)?.split(",").at(-1)?.trim()
      : process.env.NODE_ENV !== "production"
        ? request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
        : null;
  // Production never guesses which client-IP header is trustworthy. Configure the header your edge
  // overwrites; otherwise all unknown traffic shares a deliberately conservative bucket.
  return header || "unavailable";
}

export async function consumeRateLimit(input: {
  scope: string;
  identifier: string;
  limit: number;
  windowMs: number;
  cost?: number;
}) {
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / input.windowMs) * input.windowMs);
  const expiresAt = new Date(windowStart.getTime() + input.windowMs * 2);
  const identifierHash = hash(input.identifier);
  const cost = Math.max(1, Math.floor(input.cost ?? 1));
  const [row] = await getDatabase().insert(securityRateLimits).values({
    scope: input.scope,
    identifierHash,
    windowStart,
    count: cost,
    expiresAt,
    updatedAt: new Date(now),
  }).onConflictDoUpdate({
    target: [securityRateLimits.scope, securityRateLimits.identifierHash, securityRateLimits.windowStart],
    set: {
      count: sql`${securityRateLimits.count} + ${cost}`,
      expiresAt,
      updatedAt: new Date(now),
    },
  }).returning({ count: securityRateLimits.count });

  // Opportunistic cleanup keeps the table bounded without introducing another scheduled job.
  if (Math.random() < 0.01) {
    await getDatabase().delete(securityRateLimits).where(lt(securityRateLimits.expiresAt, new Date(now))).catch(() => undefined);
  }
  const count = row?.count ?? input.limit + 1;
  return {
    allowed: count <= input.limit,
    count,
    remaining: Math.max(0, input.limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((windowStart.getTime() + input.windowMs - now) / 1000)),
  };
}

export async function resetRateLimit(scope: string, identifier: string) {
  await getDatabase().delete(securityRateLimits).where(and(
    eq(securityRateLimits.scope, scope),
    eq(securityRateLimits.identifierHash, hash(identifier)),
  ));
}

export async function recordSecurityAuditEvent(input: {
  actorType: "owner" | "user" | "system" | "anonymous";
  actorId: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome: "success" | "failure" | "blocked";
  source?: string | null;
  metadata?: Record<string, unknown>;
}) {
  await getDatabase().insert(securityAuditEvents).values({
    actorType: input.actorType,
    actorId: input.actorType === "user" || input.actorType === "anonymous" ? hash(input.actorId) : input.actorId,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    outcome: input.outcome,
    sourceIpHash: input.source ? hash(input.source) : null,
    metadata: input.metadata ?? {},
  });
}

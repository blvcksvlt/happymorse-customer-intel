import {
  deleteDirectoryUserRecord,
  getDirectoryUser,
  getDirectoryUsers,
  updateDirectoryUserRecord,
  upsertDirectoryMembership,
  upsertDirectoryOrganization,
  upsertDirectoryUser,
} from "@happymorse/database/account-directory";
import { dieSessionCookie, validateOwnerSession } from "@happymorse/die/auth";
import { recordSecurityAuditEvent, requestSource } from "@happymorse/database/security";
import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { clerkClient } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync-users") }),
  z.object({
    action: z.literal("delete-user"),
    userId: z.string().min(1),
    confirmation: z.literal("DELETE"),
  }),
  z.object({
    action: z.literal("update-user"),
    userId: z.string().min(1),
    firstName: z.string().max(128),
    lastName: z.string().max(128),
    email: z.string().email(),
    status: z.enum(["active", "blocked"]),
    organizationId: z.string().nullable().optional(),
    organizationName: z.string().max(256).nullable().optional(),
  }),
]);

async function authorized() {
  const store = await cookies();
  return validateOwnerSession(store.get(dieSessionCookie)?.value);
}

function failure(error: unknown, status = 400) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "User directory request failed" }, { status });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (process.env.DIE_PUBLIC_APP_URL) {
    try { return origin === new URL(process.env.DIE_PUBLIC_APP_URL).origin; } catch { return false; }
  }
  return process.env.NODE_ENV !== "production" && origin === new URL(request.url).origin;
}

async function syncUsersFromClerk() {
  const client = await clerkClient();
  let offset = 0;
  let synced = 0;
  while (true) {
    const page = await client.users.getUserList({ limit: 100, offset, orderBy: "-created_at" });
    for (const user of page.data) {
      const email = user.emailAddresses.find((item) => item.id === user.primaryEmailAddressId)?.emailAddress
        ?? user.emailAddresses[0]?.emailAddress;
      if (!email) continue;
      await upsertDirectoryUser({
        clerkUserId: user.id,
        primaryEmail: email,
        firstName: user.firstName,
        lastName: user.lastName,
        status: user.banned || user.locked ? "blocked" : "active",
        signedUpAt: new Date(user.createdAt),
        lastAccessAt: user.lastActiveAt || user.lastSignInAt ? new Date(user.lastActiveAt ?? user.lastSignInAt!) : null,
        clerkUpdatedAt: new Date(user.updatedAt),
      });
      const memberships = await client.users.getOrganizationMembershipList({ userId: user.id, limit: 100 });
      for (const membership of memberships.data) {
        await upsertDirectoryOrganization({
          clerkOrganizationId: membership.organization.id,
          name: membership.organization.name,
          slug: membership.organization.slug,
          clerkCreatedAt: new Date(membership.organization.createdAt),
        });
        await upsertDirectoryMembership({
          clerkUserId: user.id,
          clerkOrganizationId: membership.organization.id,
          role: membership.role,
          joinedAt: new Date(membership.createdAt),
        });
      }
      synced += 1;
    }
    offset += page.data.length;
    if (page.data.length === 0 || offset >= page.totalCount) break;
  }
  return synced;
}

export async function GET(request: Request) {
  try {
    if (!await authorized()) return failure(new Error("Owner authentication required"), 401);
    const userId = new URL(request.url).searchParams.get("userId");
    if (userId) {
      let user = await getDirectoryUser(userId);
      if (!user) {
        await syncUsersFromClerk();
        user = await getDirectoryUser(userId);
      }
      return user ? NextResponse.json({ user }) : failure(new Error("User not found"), 404);
    }

    let syncWarning: string | null = null;
    try {
      // Clerk webhooks are eventually consistent and may not be available during
      // local development. Refresh on every directory visit so a populated local
      // table can never hide users who signed up after the first backfill.
      await syncUsersFromClerk();
    } catch (error) {
      syncWarning = error instanceof Error ? error.message : "Clerk sync failed";
    }
    const users = await getDirectoryUsers();
    return NextResponse.json({ users, syncWarning });
  } catch (error) {
    return failure(error, 500);
  }
}

export async function POST(request: Request) {
  let auditAction = "unknown";
  let auditTarget: string | null = null;
  try {
    if (!await authorized()) return failure(new Error("Owner authentication required"), 401);
    if (!sameOrigin(request)) return failure(new Error("Cross-origin request rejected"), 403);
    const input = actionSchema.parse(await request.json());
    auditAction = input.action;
    auditTarget = "userId" in input ? input.userId : null;
    if (input.action === "sync-users") {
      const synced = await syncUsersFromClerk();
      await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "users.sync", outcome: "success", source: requestSource(request), metadata: { synced } });
      return NextResponse.json({ synced, users: await getDirectoryUsers() });
    }

    const existing = await getDirectoryUser(input.userId);
    if (!existing) return failure(new Error("User not found"), 404);
    if (input.action === "delete-user") {
      if (existing.status === "deleted") return NextResponse.json({ user: existing });

      // Clerk is removed first so a failed identity deletion can never leave the
      // application database claiming that an account no longer has access.
      const client = await clerkClient();
      try {
        await client.users.deleteUser(input.userId);
      } catch (error) {
        // A retry after Clerk accepted deletion but the database response failed
        // is safe: "not found" means identity access is already gone.
        if (!isClerkAPIResponseError(error) || error.status !== 404) throw error;
      }
      const user = await deleteDirectoryUserRecord(input.userId);
      if (!user) return failure(new Error("User disappeared before the database deletion could complete"), 409);
      await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "users.delete", targetType: "user", targetId: input.userId, outcome: "success", source: requestSource(request) });
      return NextResponse.json({ user });
    }
    if (existing.status === "deleted") return failure(new Error("Deleted users are retained as read-only records"), 409);

    const client = await clerkClient();
    const clerkUser = await client.users.getUser(input.userId);
    await client.users.updateUser(input.userId, { firstName: input.firstName, lastName: input.lastName });
    if (existing.primaryEmail.toLowerCase() !== input.email.trim().toLowerCase()) {
      const matchingEmail = clerkUser.emailAddresses.find((item) => item.emailAddress.toLowerCase() === input.email.trim().toLowerCase());
      if (matchingEmail) await client.emailAddresses.updateEmailAddress(matchingEmail.id, { verified: true, primary: true });
      else await client.emailAddresses.createEmailAddress({ userId: input.userId, emailAddress: input.email.trim(), verified: true, primary: true });
    }
    if (input.status === "blocked" && !clerkUser.banned) await client.users.banUser(input.userId);
    if (input.status === "active") {
      if (clerkUser.banned) await client.users.unbanUser(input.userId);
      if (clerkUser.locked) await client.users.unlockUser(input.userId);
    }
    if (input.organizationId && input.organizationName?.trim()) {
      await client.organizations.updateOrganization(input.organizationId, { name: input.organizationName.trim() });
    }
    const user = await updateDirectoryUserRecord({
      clerkUserId: input.userId,
      primaryEmail: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      status: input.status,
      organizationId: input.organizationId,
      organizationName: input.organizationName,
    });
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: "users.update", targetType: "user", targetId: input.userId, outcome: "success", source: requestSource(request), metadata: { status: input.status, organizationChanged: Boolean(input.organizationId && input.organizationName?.trim()) } });
    return NextResponse.json({ user });
  } catch (error) {
    await recordSecurityAuditEvent({ actorType: "owner", actorId: "owner", action: `users.${auditAction}`, targetType: auditTarget ? "user" : null, targetId: auditTarget, outcome: "failure", source: requestSource(request), metadata: { error: error instanceof z.ZodError ? "invalid_input" : "operation_failed" } }).catch(() => undefined);
    return failure(error, error instanceof z.ZodError ? 400 : 500);
  }
}

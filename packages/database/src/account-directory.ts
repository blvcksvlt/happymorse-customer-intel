import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDatabase, withAdminDatabase } from "./client";
import {
  appPayments,
  appSubscriptions,
  appOrganizationMemberships,
  appOrganizations,
  appUsers,
  appWebhookEvents,
  artifacts,
  artifactVersions,
  decisionCardDismissals,
  dieMatchReviews,
  externalActionRequests,
  externalPublications,
  externalWorkLinks,
  feedback,
  groupingCorrections,
  integrationConnections,
  integrationOauthStates,
  inviteCodes,
  inviteRequests,
  onboardingProfiles,
  productAreas,
  productContextItems,
  productDecisions,
  sourceDocuments,
} from "./schema";

export type DirectoryUserStatus = "active" | "blocked" | "deleted";

export type DirectoryUserInput = {
  clerkUserId: string;
  primaryEmail: string;
  firstName?: string | null;
  lastName?: string | null;
  status?: DirectoryUserStatus;
  signedUpAt: Date;
  lastAccessAt?: Date | null;
  clerkUpdatedAt?: Date | null;
};

export type DirectoryOrganizationInput = {
  clerkOrganizationId: string;
  name: string;
  slug?: string | null;
  clerkCreatedAt?: Date | null;
};

export type DirectoryUserView = {
  clerkUserId: string;
  primaryEmail: string;
  firstName: string;
  lastName: string;
  name: string;
  status: DirectoryUserStatus;
  signedUpAt: string;
  lastAccessAt: string | null;
  inviteCode: string | null;
  accessGrantedAt: string | null;
  organizations: Array<{ clerkOrganizationId: string; name: string; slug: string | null; role: string }>;
};

const normalizeEmail = (value: string) => value.trim().toLowerCase();
const iso = (value: Date | null) => value?.toISOString() ?? null;

export async function upsertDirectoryUser(input: DirectoryUserInput) {
  const now = new Date();
  const values = {
    clerkUserId: input.clerkUserId,
    primaryEmail: normalizeEmail(input.primaryEmail),
    firstName: input.firstName?.trim() ?? "",
    lastName: input.lastName?.trim() ?? "",
    status: input.status ?? "active",
    signedUpAt: input.signedUpAt,
    lastAccessAt: input.lastAccessAt ?? null,
    clerkUpdatedAt: input.clerkUpdatedAt ?? null,
    deletedAt: input.status === "deleted" ? now : null,
    updatedAt: now,
  };
  await getDatabase().insert(appUsers).values(values).onConflictDoUpdate({
    target: appUsers.clerkUserId,
    set: {
      primaryEmail: values.primaryEmail,
      firstName: values.firstName,
      lastName: values.lastName,
      ...(input.status ? { status: values.status, deletedAt: values.deletedAt } : {}),
      ...(input.clerkUpdatedAt !== undefined ? { signedUpAt: values.signedUpAt, clerkUpdatedAt: values.clerkUpdatedAt } : {}),
      ...(input.lastAccessAt !== undefined ? { lastAccessAt: values.lastAccessAt } : {}),
      updatedAt: now,
    },
    // A delayed Clerk page or webhook must never resurrect an audit tombstone.
    setWhere: ne(appUsers.status, "deleted"),
  });
}

export async function ensureDirectoryUser(input: DirectoryUserInput) {
  await getDatabase().insert(appUsers).values({
    clerkUserId: input.clerkUserId,
    primaryEmail: normalizeEmail(input.primaryEmail),
    firstName: input.firstName?.trim() ?? "",
    lastName: input.lastName?.trim() ?? "",
    status: input.status ?? "active",
    signedUpAt: input.signedUpAt,
    lastAccessAt: input.lastAccessAt ?? null,
    clerkUpdatedAt: input.clerkUpdatedAt ?? null,
    deletedAt: input.status === "deleted" ? new Date() : null,
    updatedAt: new Date(),
  }).onConflictDoNothing();
}

export async function deleteDirectoryUserRecord(clerkUserId: string) {
  return withAdminDatabase(async () => {
  const db = getDatabase();
  const now = new Date();
  const changed = await db.transaction(async (tx) => {
    // Serialize deletion with any concurrent profile update or webhook delivery.
    const [lockedUser] = await tx.select({ clerkUserId: appUsers.clerkUserId })
      .from(appUsers)
      .where(eq(appUsers.clerkUserId, clerkUserId))
      .for("update")
      .limit(1);
    if (!lockedUser) return false;

    // Memberships and the audit tombstone are one atomic database change. Product
    // records remain attached to the organization rather than being cascade-deleted.
    await tx.delete(appOrganizationMemberships).where(eq(appOrganizationMemberships.clerkUserId, clerkUserId));
    await tx.delete(inviteRequests).where(eq(inviteRequests.clerkUserId, clerkUserId));
    await tx.update(inviteCodes).set({ usedByUserId: null, updatedAt: now }).where(eq(inviteCodes.usedByUserId, clerkUserId));
    const anonymousId = createHash("sha256").update(clerkUserId).digest("hex").slice(0, 24);
    const anonymousActor = `deleted:${anonymousId}`;
    await tx.update(appSubscriptions).set({ clerkUserId: null, updatedAt: now }).where(eq(appSubscriptions.clerkUserId, clerkUserId));
    await tx.update(appPayments).set({ clerkUserId: null, updatedAt: now }).where(eq(appPayments.clerkUserId, clerkUserId));
    await tx.update(onboardingProfiles).set({ userId: anonymousActor, updatedAt: now }).where(eq(onboardingProfiles.userId, clerkUserId));
    await tx.update(feedback).set({ createdByUserId: anonymousActor, updatedAt: now }).where(eq(feedback.createdByUserId, clerkUserId));
    await tx.update(sourceDocuments).set({
      metadata: sql`jsonb_set(jsonb_set(${sourceDocuments.metadata}, '{actor,userId}', to_jsonb(${anonymousActor}::text), true), '{actor,name}', '"Deleted user"'::jsonb, true)`,
      updatedAt: now,
    }).where(sql`${sourceDocuments.metadata}->'actor'->>'userId' = ${clerkUserId}`);
    await tx.update(productAreas).set({ createdByUserId: anonymousActor, updatedAt: now }).where(eq(productAreas.createdByUserId, clerkUserId));
    await tx.update(productContextItems).set({ createdByUserId: anonymousActor, updatedAt: now }).where(eq(productContextItems.createdByUserId, clerkUserId));
    await tx.update(groupingCorrections).set({ actorUserId: anonymousActor, actorName: "Deleted user" }).where(eq(groupingCorrections.actorUserId, clerkUserId));
    await tx.update(decisionCardDismissals).set({ dismissedByUserId: anonymousActor }).where(eq(decisionCardDismissals.dismissedByUserId, clerkUserId));
    await tx.update(dieMatchReviews).set({ resolvedByUserId: anonymousActor, resolvedByName: "Deleted user", updatedAt: now }).where(eq(dieMatchReviews.resolvedByUserId, clerkUserId));
    await tx.update(integrationConnections).set({ connectedByUserId: anonymousActor, updatedAt: now }).where(eq(integrationConnections.connectedByUserId, clerkUserId));
    await tx.update(integrationOauthStates).set({ userId: anonymousActor }).where(eq(integrationOauthStates.userId, clerkUserId));
    await tx.update(externalWorkLinks).set({ createdByUserId: anonymousActor }).where(eq(externalWorkLinks.createdByUserId, clerkUserId));
    await tx.update(externalPublications).set({ createdByUserId: anonymousActor, updatedAt: now }).where(eq(externalPublications.createdByUserId, clerkUserId));
    await tx.update(externalActionRequests).set({ approvedByUserId: anonymousActor, updatedAt: now }).where(eq(externalActionRequests.approvedByUserId, clerkUserId));
    await tx.update(productDecisions).set({ decisionMakerUserId: anonymousActor, decisionMakerName: "Deleted user" }).where(eq(productDecisions.decisionMakerUserId, clerkUserId));
    await tx.update(artifacts).set({ createdByUserId: anonymousActor, approvedByUserId: null, updatedAt: now }).where(eq(artifacts.createdByUserId, clerkUserId));
    await tx.update(artifacts).set({ approvedByUserId: null, updatedAt: now }).where(eq(artifacts.approvedByUserId, clerkUserId));
    await tx.update(artifactVersions).set({ createdByUserId: anonymousActor, createdByName: "Deleted user" }).where(eq(artifactVersions.createdByUserId, clerkUserId));
    await tx.update(appUsers).set({
      primaryEmail: `deleted+${anonymousId}@deleted.invalid`,
      firstName: "",
      lastName: "",
      status: "deleted",
      inviteCode: null,
      accessGrantedAt: null,
      deletedAt: now,
      lastAccessAt: null,
      clerkUpdatedAt: null,
      updatedAt: now,
    }).where(eq(appUsers.clerkUserId, clerkUserId));
    return true;
  });
  return changed ? getDirectoryUser(clerkUserId) : null;
  });
}

export async function markDirectoryUserDeleted(clerkUserId: string) {
  await deleteDirectoryUserRecord(clerkUserId);
}

export async function touchDirectoryUser(clerkUserId: string, lastAccessAt = new Date()) {
  await getDatabase().update(appUsers).set({ lastAccessAt, updatedAt: new Date() }).where(eq(appUsers.clerkUserId, clerkUserId));
}

export async function upsertDirectoryOrganization(input: DirectoryOrganizationInput) {
  const now = new Date();
  const values = {
    clerkOrganizationId: input.clerkOrganizationId,
    name: input.name.trim(),
    slug: input.slug ?? null,
    clerkCreatedAt: input.clerkCreatedAt ?? null,
    deletedAt: null,
    updatedAt: now,
  };
  await getDatabase().insert(appOrganizations).values(values).onConflictDoUpdate({
    target: appOrganizations.clerkOrganizationId,
    set: { name: values.name, slug: values.slug, clerkCreatedAt: values.clerkCreatedAt, deletedAt: null, updatedAt: now },
  });
}

export async function markDirectoryOrganizationDeleted(clerkOrganizationId: string) {
  const now = new Date();
  await getDatabase().update(appOrganizations).set({ deletedAt: now, updatedAt: now }).where(eq(appOrganizations.clerkOrganizationId, clerkOrganizationId));
}

export async function upsertDirectoryMembership(input: { clerkUserId: string; clerkOrganizationId: string; role: string; joinedAt?: Date | null }) {
  const now = new Date();
  await getDatabase().transaction(async (tx) => {
    const [user] = await tx.select({ status: appUsers.status })
      .from(appUsers)
      .where(eq(appUsers.clerkUserId, input.clerkUserId))
      .for("update")
      .limit(1);
    if (!user || user.status === "deleted") return;
    await tx.insert(appOrganizationMemberships).values({ ...input, joinedAt: input.joinedAt ?? null, updatedAt: now }).onConflictDoUpdate({
      target: [appOrganizationMemberships.clerkUserId, appOrganizationMemberships.clerkOrganizationId],
      set: { role: input.role, joinedAt: input.joinedAt ?? null, updatedAt: now },
    });
  });
}

export async function deleteDirectoryMembership(clerkUserId: string, clerkOrganizationId: string) {
  await getDatabase().delete(appOrganizationMemberships).where(and(
    eq(appOrganizationMemberships.clerkUserId, clerkUserId),
    eq(appOrganizationMemberships.clerkOrganizationId, clerkOrganizationId),
  ));
}

export async function beginDirectoryWebhook(eventId: string, eventType: string) {
  const db = getDatabase();
  const now = new Date();
  const inserted = await db.insert(appWebhookEvents).values({ eventId, eventType, status: "processing", updatedAt: now }).onConflictDoNothing().returning({ eventId: appWebhookEvents.eventId });
  if (inserted.length) return true;
  const retried = await db.update(appWebhookEvents).set({ eventType, status: "processing", error: null, processedAt: null, updatedAt: now })
    .where(and(eq(appWebhookEvents.eventId, eventId), eq(appWebhookEvents.status, "failed")))
    .returning({ eventId: appWebhookEvents.eventId });
  return retried.length > 0;
}

export async function completeDirectoryWebhook(eventId: string) {
  const now = new Date();
  await getDatabase().update(appWebhookEvents).set({ status: "completed", processedAt: now, error: null, updatedAt: now }).where(eq(appWebhookEvents.eventId, eventId));
}

export async function failDirectoryWebhook(eventId: string, error: unknown) {
  await getDatabase().update(appWebhookEvents).set({
    status: "failed",
    error: error instanceof Error ? error.message.slice(0, 2_000) : "Unknown webhook processing error",
    updatedAt: new Date(),
  }).where(eq(appWebhookEvents.eventId, eventId));
}

async function hydrateUsers(users: Array<typeof appUsers.$inferSelect>): Promise<DirectoryUserView[]> {
  if (users.length === 0) return [];
  const userIds = users.map((user) => user.clerkUserId);
  const memberships = await getDatabase().select({
    clerkUserId: appOrganizationMemberships.clerkUserId,
    clerkOrganizationId: appOrganizationMemberships.clerkOrganizationId,
    role: appOrganizationMemberships.role,
    name: appOrganizations.name,
    slug: appOrganizations.slug,
  }).from(appOrganizationMemberships).innerJoin(appOrganizations, eq(appOrganizationMemberships.clerkOrganizationId, appOrganizations.clerkOrganizationId)).where(inArray(appOrganizationMemberships.clerkUserId, userIds));
  return users.map((user) => {
    const userOrganizations = memberships.filter((membership) => membership.clerkUserId === user.clerkUserId);
    return {
      clerkUserId: user.clerkUserId,
      primaryEmail: user.primaryEmail,
      firstName: user.firstName,
      lastName: user.lastName,
      name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.primaryEmail,
      status: user.status as DirectoryUserStatus,
      signedUpAt: user.signedUpAt.toISOString(),
      lastAccessAt: iso(user.lastAccessAt),
      inviteCode: user.inviteCode,
      accessGrantedAt: iso(user.accessGrantedAt),
      organizations: userOrganizations.map((membership) => ({
        clerkOrganizationId: membership.clerkOrganizationId,
        name: membership.name,
        slug: membership.slug,
        role: membership.role,
      })),
    };
  });
}

export async function getDirectoryUsers() {
  const users = await getDatabase().select().from(appUsers).orderBy(desc(appUsers.signedUpAt));
  return hydrateUsers(users);
}

export async function getDirectoryUser(clerkUserId: string) {
  const users = await getDatabase().select().from(appUsers).where(eq(appUsers.clerkUserId, clerkUserId)).limit(1);
  const [user] = await hydrateUsers(users);
  return user ?? null;
}

export async function updateDirectoryUserRecord(input: {
  clerkUserId: string;
  primaryEmail: string;
  firstName: string;
  lastName: string;
  status: Exclude<DirectoryUserStatus, "deleted">;
  organizationId?: string | null;
  organizationName?: string | null;
}) {
  const db = getDatabase();
  await db.transaction(async (tx) => {
    await tx.update(appUsers).set({
      primaryEmail: normalizeEmail(input.primaryEmail),
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      status: input.status,
      deletedAt: null,
      updatedAt: new Date(),
    }).where(eq(appUsers.clerkUserId, input.clerkUserId));
    if (input.organizationId && input.organizationName?.trim()) {
      await tx.update(appOrganizations).set({ name: input.organizationName.trim(), updatedAt: new Date() }).where(eq(appOrganizations.clerkOrganizationId, input.organizationId));
    }
  });
  return getDirectoryUser(input.clerkUserId);
}

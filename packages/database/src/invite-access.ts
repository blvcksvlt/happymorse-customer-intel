import { randomBytes } from "node:crypto";
import { and, count, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "./client";
import { appUsers, inviteCodes, inviteRequests } from "./schema";

export type InviteCodeStatus = "unused" | "used";
export type InviteRequestStatus = "pending" | "approved" | "declined";
export type InviteTeamSize = "1-10" | "11-50" | "51-200" | "201-1000" | "1000+";

export type InviteCodeView = {
  id: string;
  code: string;
  status: InviteCodeStatus;
  maxUses: number;
  useCount: number;
  remainingUses: number;
  usedByUserId: string | null;
  usedByEmail: string | null;
  usedByEmails: string[];
  usedAt: string | null;
  createdAt: string;
};

export type InviteRequestView = {
  id: string;
  /** Empty for a request left on the landing page before the person had an account. */
  clerkUserId: string | null;
  email: string;
  name: string | null;
  companyName: string | null;
  companyWebsite: string | null;
  teamSize: InviteTeamSize | null;
  status: InviteRequestStatus;
  submittedAt: string;
};

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const normalizeCode = (value: string) => value.trim().toUpperCase();

function randomCode() {
  const bytes = randomBytes(6);
  let suffix = "";
  for (const byte of bytes) suffix += inviteAlphabet[byte % inviteAlphabet.length];
  return `HM-${suffix}`;
}

export async function hasInviteAccess(clerkUserId: string) {
  // The shared demo account ("Try the demo") never needs an invite code.
  const demoUserId = process.env.DEMO_USER_ID?.trim();
  if (demoUserId && clerkUserId === demoUserId) return true;
  const [user] = await getDatabase().select({ accessGrantedAt: appUsers.accessGrantedAt, status: appUsers.status })
    .from(appUsers)
    .where(eq(appUsers.clerkUserId, clerkUserId))
    .limit(1);
  return Boolean(user?.accessGrantedAt && user.status !== "deleted");
}

export async function redeemInviteCode(clerkUserId: string, rawCode: string) {
  const code = normalizeCode(rawCode);
  return getDatabase().transaction(async (tx) => {
    const [user] = await tx.select({ accessGrantedAt: appUsers.accessGrantedAt, status: appUsers.status })
      .from(appUsers)
      .where(eq(appUsers.clerkUserId, clerkUserId))
      .for("update")
      .limit(1);
    if (!user || user.status === "deleted") return { ok: false as const, reason: "account-unavailable" as const };
    if (user.accessGrantedAt) return { ok: true as const, alreadyGranted: true };

    const [invite] = await tx.select({ id: inviteCodes.id, status: inviteCodes.status, maxUses: inviteCodes.maxUses })
      .from(inviteCodes)
      .where(eq(inviteCodes.code, code))
      .for("update")
      .limit(1);
    if (!invite) return { ok: false as const, reason: "invalid" as const };
    if (invite.status !== "unused") return { ok: false as const, reason: "used" as const };

    // The invite row lock serializes every redemption for this code. Counting
    // after taking that lock makes the limit check and subsequent redemption a
    // single atomic operation even when several users submit simultaneously.
    const [usage] = await tx.select({ value: count() }).from(appUsers).where(eq(appUsers.inviteCode, code));
    const useCount = Number(usage?.value ?? 0);
    if (useCount >= invite.maxUses) {
      const now = new Date();
      await tx.update(inviteCodes).set({ status: "used", updatedAt: now }).where(eq(inviteCodes.id, invite.id));
      return { ok: false as const, reason: "used" as const };
    }

    const now = new Date();
    const nextUseCount = useCount + 1;
    await tx.update(inviteCodes).set({
      status: nextUseCount >= invite.maxUses ? "used" : "unused",
      usedByUserId: clerkUserId,
      usedAt: now,
      updatedAt: now,
    })
      .where(eq(inviteCodes.id, invite.id));
    await tx.update(appUsers).set({ inviteCode: code, accessGrantedAt: now, updatedAt: now })
      .where(eq(appUsers.clerkUserId, clerkUserId));
    return { ok: true as const, alreadyGranted: false };
  });
}

export async function submitInviteRequest(input: {
  clerkUserId: string;
  email: string;
  name: string;
  companyName: string;
  companyWebsite: string;
  teamSize: InviteTeamSize;
}) {
  const now = new Date();
  const values = {
    ...input,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    companyName: input.companyName.trim(),
    companyWebsite: input.companyWebsite.trim(),
    status: "pending" as const,
    submittedAt: now,
    updatedAt: now,
  };
  await getDatabase().insert(inviteRequests).values(values).onConflictDoUpdate({
    target: inviteRequests.clerkUserId,
    set: {
      email: values.email,
      name: values.name,
      companyName: values.companyName,
      companyWebsite: values.companyWebsite,
      teamSize: values.teamSize,
      status: values.status,
      submittedAt: now,
      updatedAt: now,
    },
  });
  return getInviteRequestForUser(input.clerkUserId);
}

export async function getInviteRequestForUser(clerkUserId: string) {
  const [request] = await getDatabase().select().from(inviteRequests)
    .where(eq(inviteRequests.clerkUserId, clerkUserId))
    .limit(1);
  return request ? {
    ...request,
    status: request.status as InviteRequestStatus,
    teamSize: request.teamSize as InviteTeamSize | null,
    submittedAt: request.submittedAt.toISOString(),
  } satisfies InviteRequestView : null;
}

export async function createInviteCode(maxUses = 1) {
  if (!Number.isSafeInteger(maxUses) || maxUses < 1) throw new Error("Invite code usage limit must be at least 1");
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = randomCode();
    const [created] = await getDatabase().insert(inviteCodes).values({ code, maxUses }).onConflictDoNothing()
      .returning({ id: inviteCodes.id, code: inviteCodes.code });
    if (created) return created;
  }
  throw new Error("Could not generate a unique invite code");
}

export async function setInviteCodeStatus(id: string, status: InviteCodeStatus) {
  return getDatabase().transaction(async (tx) => {
    const [locked] = await tx.select({ id: inviteCodes.id, code: inviteCodes.code, maxUses: inviteCodes.maxUses })
      .from(inviteCodes)
      .where(eq(inviteCodes.id, id))
      .for("update")
      .limit(1);
    if (!locked) return { ok: false as const, reason: "not-found" as const };

    const [usage] = await tx.select({ value: count() }).from(appUsers).where(eq(appUsers.inviteCode, locked.code));
    const useCount = Number(usage?.value ?? 0);
    if (status === "unused" && useCount >= locked.maxUses) {
      return { ok: false as const, reason: "exhausted" as const };
    }

    const now = new Date();
    await tx.update(inviteCodes).set({ status, updatedAt: now }).where(eq(inviteCodes.id, id));
    return { ok: true as const };
  });
}

export async function setInviteCodeMaxUses(id: string, maxUses: number) {
  if (!Number.isSafeInteger(maxUses) || maxUses < 1) return { ok: false as const, reason: "invalid-limit" as const };
  return getDatabase().transaction(async (tx) => {
    const [locked] = await tx.select({ id: inviteCodes.id, code: inviteCodes.code })
      .from(inviteCodes)
      .where(eq(inviteCodes.id, id))
      .for("update")
      .limit(1);
    if (!locked) return { ok: false as const, reason: "not-found" as const };

    const [usage] = await tx.select({ value: count() }).from(appUsers).where(eq(appUsers.inviteCode, locked.code));
    const useCount = Number(usage?.value ?? 0);
    if (maxUses < useCount) return { ok: false as const, reason: "below-current-usage" as const };

    const now = new Date();
    await tx.update(inviteCodes).set({
      maxUses,
      status: useCount >= maxUses ? "used" : "unused",
      updatedAt: now,
    }).where(eq(inviteCodes.id, id));
    return { ok: true as const };
  });
}

export async function listInviteCodes(): Promise<InviteCodeView[]> {
  const database = getDatabase();
  const [rows, redemptions] = await Promise.all([database.select({
    id: inviteCodes.id,
    code: inviteCodes.code,
    status: inviteCodes.status,
    maxUses: inviteCodes.maxUses,
    usedByUserId: inviteCodes.usedByUserId,
    usedByEmail: appUsers.primaryEmail,
    usedAt: inviteCodes.usedAt,
    createdAt: inviteCodes.createdAt,
  }).from(inviteCodes).leftJoin(appUsers, eq(inviteCodes.usedByUserId, appUsers.clerkUserId)).orderBy(desc(inviteCodes.createdAt)), database.select({
    code: appUsers.inviteCode,
    email: appUsers.primaryEmail,
  }).from(appUsers).where(isNotNull(appUsers.inviteCode))]);

  const emailsByCode = new Map<string, string[]>();
  for (const redemption of redemptions) {
    if (!redemption.code) continue;
    const emails = emailsByCode.get(redemption.code) ?? [];
    emails.push(redemption.email);
    emailsByCode.set(redemption.code, emails);
  }
  return rows.map((row) => ({
    ...row,
    status: row.status as InviteCodeStatus,
    useCount: emailsByCode.get(row.code)?.length ?? 0,
    remainingUses: Math.max(0, row.maxUses - (emailsByCode.get(row.code)?.length ?? 0)),
    usedByEmails: emailsByCode.get(row.code) ?? [],
    usedAt: row.usedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function listInviteRequests(): Promise<InviteRequestView[]> {
  const rows = await getDatabase().select().from(inviteRequests).orderBy(desc(inviteRequests.submittedAt));
  return rows.map((row) => ({
    ...row,
    status: row.status as InviteRequestStatus,
    teamSize: row.teamSize as InviteTeamSize | null,
    submittedAt: row.submittedAt.toISOString(),
  }));
}

/**
 * "Send me an invite code" on the landing page: only an email, no account yet. It joins the same
 * invite requests the owner reviews in DIE Console. Asking again with the same email refreshes the date.
 */
export async function submitWebsiteInviteRequest(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const now = new Date();
  const database = getDatabase();
  const [existing] = await database.select({ id: inviteRequests.id }).from(inviteRequests)
    .where(and(eq(inviteRequests.email, email), isNull(inviteRequests.clerkUserId)))
    .limit(1);
  if (existing) {
    await database.update(inviteRequests).set({ submittedAt: now, updatedAt: now }).where(eq(inviteRequests.id, existing.id));
    return;
  }
  await database.insert(inviteRequests).values({ email, status: "pending", submittedAt: now, updatedAt: now }).onConflictDoNothing();
}

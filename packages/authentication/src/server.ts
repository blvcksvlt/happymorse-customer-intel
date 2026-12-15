import { auth } from "@clerk/nextjs/server";
import { hasInviteAccess } from "@happymorse/database/invite-access";

export async function requireUser() {
  const session = await auth();
  if (!session.userId) throw new Error("Authentication required");
  return session;
}

export async function requireOrganization() {
  const session = await requireUser();
  if (!await hasInviteAccess(session.userId)) throw new Error("Invite access required");
  if (!session.orgId) throw new Error("An active organization is required");
  return session;
}

export async function requireOrganizationRole(role: "org:admin" | "org:member") {
  const session = await requireOrganization();
  if (!session.has({ role })) throw new Error("Organization role required");
  return session;
}

export async function getOrganizationContext() {
  const session = await requireOrganization();
  return {
    organizationId: session.orgId!,
    organizationSlug: session.orgSlug,
    organizationRole: session.orgRole,
    userId: session.userId,
  };
}

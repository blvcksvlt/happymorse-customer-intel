import { clerkClient } from "@clerk/nextjs/server";

// Naming a workspace belongs to sign-up alone. Anyone who is already a member of one has it opened for
// them instead of being asked again, which is what used to create a second (and third) empty workspace.
export async function firstWorkspace(userId: string) {
  const memberships = await (await clerkClient()).users.getOrganizationMembershipList({ userId, limit: 1 });
  const organization = memberships.data[0]?.organization;
  return organization ? { id: organization.id, name: organization.name } : null;
}

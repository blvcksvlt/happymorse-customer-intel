import { clerkClient } from "@clerk/nextjs/server";
import { upsertDirectoryUser } from "@happymorse/database/account-directory";

export async function syncCurrentUser(userId: string) {
  const user = await (await clerkClient()).users.getUser(userId);
  const primaryEmail = user.emailAddresses.find((item) => item.id === user.primaryEmailAddressId)?.emailAddress
    ?? user.emailAddresses[0]?.emailAddress;
  if (!primaryEmail) throw new Error("Your account needs an email address before access can be requested.");

  await upsertDirectoryUser({
    clerkUserId: user.id,
    primaryEmail,
    firstName: user.firstName,
    lastName: user.lastName,
    status: user.banned || user.locked ? "blocked" : "active",
    signedUpAt: new Date(user.createdAt),
    lastAccessAt: user.lastActiveAt || user.lastSignInAt ? new Date(user.lastActiveAt ?? user.lastSignInAt!) : null,
    clerkUpdatedAt: new Date(user.updatedAt),
  });

  return { user, primaryEmail };
}

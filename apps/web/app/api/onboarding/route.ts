import { isSameOrigin } from "@/lib/integration-redirects";
import { auth, clerkClient } from "@clerk/nextjs/server";
import {
  upsertDirectoryMembership,
  upsertDirectoryOrganization,
  upsertDirectoryUser,
} from "@happymorse/database/account-directory";
import { saveOnboardingProfile } from "@happymorse/database/onboarding";
import { hasInviteAccess } from "@happymorse/database/invite-access";
import { withTenantDatabase } from "@happymorse/database";
import { NextResponse } from "next/server";
import { z } from "zod";

const optionalWebsiteSchema = z.string().trim().max(240)
  .transform((value) => value && !/^https?:\/\//i.test(value) ? `https://${value}` : value)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch { return false; }
  }, "Enter a valid company website");

const onboardingSchema = z.object({
  organizationId: z.string().min(1),
  companyWebsite: optionalWebsiteSchema.optional().default(""),
  companySize: z.enum(["", "1-10", "11-50", "51-200", "201-1000", "1000+"]),
  productType: z.enum(["", "b2b-saas", "b2c", "marketplace", "internal", "agency", "other"]),
  productTypeOther: z.string().trim().max(120).optional().default(""),
  role: z.enum(["product", "founder", "engineering", "design", "customer-success", "sales", "other"]),
  roleOther: z.string().trim().max(120).optional().default(""),
  goals: z.array(z.enum(["centralize-feedback", "discover-problems", "prioritize-roadmap", "create-documents", "connect-delivery", "close-the-loop", "other"])).min(1).max(7),
  goalOther: z.string().trim().max(180).optional().default(""),
  feedbackSources: z.array(z.enum(["slack", "intercom", "zendesk", "notion", "csv", "calls", "email", "other"])).min(1).max(8),
  feedbackSourceOther: z.string().trim().max(180).optional().default(""),
  firstProductArea: z.string().trim().max(100).optional().default(""),
  startingAction: z.enum(["connect-integration", "explore-workspace"]),
}).superRefine((value, context) => {
  const requiredOther = [
    [value.productType === "other", value.productTypeOther, "productTypeOther"],
    [value.role === "other", value.roleOther, "roleOther"],
    [value.goals.includes("other"), value.goalOther, "goalOther"],
    [value.feedbackSources.includes("other"), value.feedbackSourceOther, "feedbackSourceOther"],
  ] as const;
  for (const [selected, detail, field] of requiredOther) {
    if (selected && !detail) context.addIssue({ code: "custom", path: [field], message: "Please describe your selection." });
  }
});

function destination(action: z.infer<typeof onboardingSchema>["startingAction"]) {
  const params = new URLSearchParams({ tour: "1" });
  if (action === "connect-integration") params.set("intent", "connect");
  return `/home?${params.toString()}`;
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Please retry from Happy Morse." }, { status: 403 });
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Sign in to finish onboarding." }, { status: 401 });
  if (!await hasInviteAccess(userId)) return NextResponse.json({ error: "Enter an invite code before onboarding." }, { status: 403 });

  const parsed = onboardingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the required onboarding fields and try again." }, { status: 400 });

  const clerk = await clerkClient();
  const memberships = await clerk.users.getOrganizationMembershipList({ userId, limit: 100 });
  const membership = memberships.data.find((item) => item.organization.id === parsed.data.organizationId);
  if (!membership) return NextResponse.json({ error: "You do not have access to that workspace." }, { status: 403 });

  // Write through to the administrative directory during onboarding. The Clerk
  // webhook remains the real-time sync path, but onboarding must not depend on a
  // webhook being configured or delivered before the owner opens DIE Console.
  const clerkUser = await clerk.users.getUser(userId);
  const primaryEmail = clerkUser.emailAddresses.find((item) => item.id === clerkUser.primaryEmailAddressId)?.emailAddress
    ?? clerkUser.emailAddresses[0]?.emailAddress;
  if (!primaryEmail) return NextResponse.json({ error: "Your account needs an email address to finish onboarding." }, { status: 400 });

  await upsertDirectoryUser({
    clerkUserId: clerkUser.id,
    primaryEmail,
    firstName: clerkUser.firstName,
    lastName: clerkUser.lastName,
    status: clerkUser.banned || clerkUser.locked ? "blocked" : "active",
    signedUpAt: new Date(clerkUser.createdAt),
    lastAccessAt: clerkUser.lastActiveAt || clerkUser.lastSignInAt
      ? new Date(clerkUser.lastActiveAt ?? clerkUser.lastSignInAt!)
      : null,
    clerkUpdatedAt: new Date(clerkUser.updatedAt),
  });
  await upsertDirectoryOrganization({
    clerkOrganizationId: membership.organization.id,
    name: membership.organization.name,
    slug: membership.organization.slug,
    clerkCreatedAt: new Date(membership.organization.createdAt),
  });
  await upsertDirectoryMembership({
    clerkUserId: clerkUser.id,
    clerkOrganizationId: membership.organization.id,
    role: membership.role,
    joinedAt: new Date(membership.createdAt),
  });
  await withTenantDatabase(parsed.data.organizationId, () => saveOnboardingProfile({
    ...parsed.data,
    userId,
    productType: parsed.data.productType === "other" ? `other: ${parsed.data.productTypeOther}` : parsed.data.productType,
    role: parsed.data.role === "other" ? `other: ${parsed.data.roleOther}` : parsed.data.role,
    goals: parsed.data.goals.map((goal) => goal === "other" ? `other: ${parsed.data.goalOther}` : goal),
    feedbackSources: parsed.data.feedbackSources.map((source) => source === "other" ? `other: ${parsed.data.feedbackSourceOther}` : source),
  }));
  return NextResponse.json({ destination: destination(parsed.data.startingAction) });
}

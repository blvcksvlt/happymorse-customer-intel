import { eq } from "drizzle-orm";
import { getDatabase, withTenantDatabase } from "./client";
import { onboardingProfiles } from "./schema";

export type OnboardingProfileInput = {
  organizationId: string;
  userId: string;
  companyWebsite?: string | null;
  companySize?: string | null;
  productType?: string | null;
  role: string;
  goals: string[];
  feedbackSources: string[];
  firstProductArea?: string | null;
  startingAction: string;
};

export async function saveOnboardingProfile(input: OnboardingProfileInput) {
  return withTenantDatabase(input.organizationId, async () => {
  const now = new Date();
  const values = {
    ...input,
    companyWebsite: input.companyWebsite?.trim() || null,
    companySize: input.companySize || null,
    productType: input.productType || null,
    firstProductArea: input.firstProductArea?.trim() || null,
    completedAt: now,
    updatedAt: now,
  };

  await getDatabase().insert(onboardingProfiles).values(values).onConflictDoUpdate({
    target: onboardingProfiles.organizationId,
    set: {
      userId: values.userId,
      companyWebsite: values.companyWebsite,
      companySize: values.companySize,
      productType: values.productType,
      role: values.role,
      goals: values.goals,
      feedbackSources: values.feedbackSources,
      firstProductArea: values.firstProductArea,
      startingAction: values.startingAction,
      completedAt: now,
      updatedAt: now,
    },
  });
  });
}

export async function hasCompletedOnboarding(organizationId: string) {
  return withTenantDatabase(organizationId, async () => {
  const [profile] = await getDatabase().select({ organizationId: onboardingProfiles.organizationId })
    .from(onboardingProfiles)
    .where(eq(onboardingProfiles.organizationId, organizationId))
    .limit(1);
  return Boolean(profile);
  });
}

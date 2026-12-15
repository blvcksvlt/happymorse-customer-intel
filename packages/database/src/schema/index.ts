import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// pgvector column without a fixed dimension; HNSW indexes are partial per dimension (see migration 0014).
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector";
  },
  toDriver(value) {
    return `[${value.join(",")}]`;
  },
  fromDriver(value) {
    return value.slice(1, -1).split(",").map(Number);
  },
});

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export type EvidenceSnapshot = {
  feedbackCount: number;
  affectedAccounts: string[];
  feedbackIds: string[];
  evidence: Array<{
    feedbackId: string;
    customerName: string;
    company: string;
    text: string;
    occurredAt: string;
  }>;
};

export type FeedbackPipelineContext = Record<string, unknown>;

export type OpportunityImpactFactors = Partial<{
  accounts: number;
  totalArr: number;
  arrKnownAccounts: number;
  maxSeverity: string;
  maxUrgency: string;
  daysSinceLastEvidence: number;
  recentEvidence: number;
  previousEvidence: number;
  segments: Record<string, number>;
  components: Record<string, number>;
  explanation: string[];
}>;

export type ArtifactCitation = {
  kind: "feedback" | "work" | "decision";
  id: string;
  label: string;
  detail: string;
  quote?: string;
  customerName?: string;
  company?: string;
  arr?: number | null;
  url?: string | null;
  occurredAt?: string;
};

export type DieMatchReviewEvidence = Array<{
  id: string;
  kind: "feedback" | "opportunity" | "feature" | "work_item" | "known_bug" | "backlog_item" | "roadmap_item" | "existing_work" | "product_strategy" | "product_area" | "decision";
  title: string;
  text: string;
  score: number;
}>;

export const appUsers = pgTable(
  "app_users",
  {
    clerkUserId: text("clerk_user_id").primaryKey(),
    primaryEmail: text("primary_email").notNull(),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    status: text("status").notNull().default("active"),
    signedUpAt: timestamp("signed_up_at", { withTimezone: true }).notNull(),
    lastAccessAt: timestamp("last_access_at", { withTimezone: true }),
    clerkUpdatedAt: timestamp("clerk_updated_at", { withTimezone: true }),
    inviteCode: text("invite_code"),
    accessGrantedAt: timestamp("access_granted_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("app_users_email_idx").on(table.primaryEmail),
    index("app_users_status_idx").on(table.status),
    index("app_users_last_access_idx").on(table.lastAccessAt),
    index("app_users_invite_code_idx").on(table.inviteCode),
    check("app_users_status_check", sql`${table.status} in ('active', 'blocked', 'deleted')`),
  ],
);

export const inviteCodes = pgTable(
  "invite_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    status: text("status").notNull().default("unused"),
    maxUses: integer("max_uses").notNull().default(1),
    usedByUserId: text("used_by_user_id").references(() => appUsers.clerkUserId, { onDelete: "set null" }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("invite_codes_code_unique").on(table.code),
    index("invite_codes_status_idx").on(table.status),
    index("invite_codes_used_by_idx").on(table.usedByUserId),
    check("invite_codes_status_check", sql`${table.status} in ('unused', 'used')`),
    check("invite_codes_max_uses_check", sql`${table.maxUses} >= 1`),
    check("invite_codes_format_check", sql`${table.code} ~ '^HM-[A-Z0-9]{6}$'`),
  ],
);

// Invite requests come from two places: the request form inside the app (a signed-in account with
// name, company, website and team size) and the landing page's "Send me an invite code" box (just an
// email, no account yet, so clerk_user_id and the team details are empty).
export const inviteRequests = pgTable(
  "invite_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clerkUserId: text("clerk_user_id").references(() => appUsers.clerkUserId, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    companyName: text("company_name"),
    companyWebsite: text("company_website"),
    teamSize: text("team_size"),
    status: text("status").notNull().default("pending"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("invite_requests_user_unique").on(table.clerkUserId),
    uniqueIndex("invite_requests_website_email_unique").on(table.email).where(sql`${table.clerkUserId} is null`),
    index("invite_requests_status_idx").on(table.status),
    index("invite_requests_email_idx").on(table.email),
    check("invite_requests_status_check", sql`${table.status} in ('pending', 'approved', 'declined')`),
    check("invite_requests_team_size_check", sql`${table.teamSize} in ('1-10', '11-50', '51-200', '201-1000', '1000+')`),
  ],
);

export const securityRateLimits = pgTable(
  "security_rate_limits",
  {
    scope: text("scope").notNull(),
    identifierHash: text("identifier_hash").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.scope, table.identifierHash, table.windowStart] }),
    index("security_rate_limits_expiry_idx").on(table.expiresAt),
  ],
);

export const securityAuditEvents = pgTable(
  "security_audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    outcome: text("outcome").notNull(),
    sourceIpHash: text("source_ip_hash"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("security_audit_events_action_idx").on(table.action),
    index("security_audit_events_created_idx").on(table.createdAt),
  ],
);

// The Rust backend's job queue (replaces Inngest). See drizzle/0024_background_jobs.sql.
export const backgroundJobs = pgTable(
  "background_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    organizationId: text("organization_id"),
    idempotencyKey: text("idempotency_key"),
    concurrencyKey: text("concurrency_key"),
    debounceKey: text("debounce_key"),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    runAt: timestamp("run_at", { withTimezone: true }).defaultNow().notNull(),
    lockedBy: text("locked_by"),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastError: text("last_error"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("background_jobs_idempotency_unique").on(table.idempotencyKey).where(sql`${table.idempotencyKey} is not null`),
    uniqueIndex("background_jobs_debounce_unique").on(table.debounceKey).where(sql`${table.debounceKey} is not null and ${table.status} = 'queued'`),
    uniqueIndex("background_jobs_one_running_unique").on(table.concurrencyKey).where(sql`${table.concurrencyKey} is not null and ${table.status} = 'running'`),
    index("background_jobs_due_idx").on(table.runAt).where(sql`${table.status} = 'queued'`),
    index("background_jobs_lease_idx").on(table.lockedUntil).where(sql`${table.status} = 'running'`),
    index("background_jobs_finished_idx").on(table.finishedAt).where(sql`${table.finishedAt} is not null`),
    index("background_jobs_organization_idx").on(table.organizationId),
    check("background_jobs_status_check", sql`${table.status} in ('queued', 'running', 'succeeded', 'failed')`),
    check("background_jobs_attempts_check", sql`${table.maxAttempts} >= 1 and ${table.attempts} >= 0`),
  ],
);

export const jobSchedules = pgTable("job_schedules", {
  name: text("name").primaryKey(),
  cron: text("cron").notNull(),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const appOrganizations = pgTable(
  "app_organizations",
  {
    clerkOrganizationId: text("clerk_organization_id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug"),
    clerkCreatedAt: timestamp("clerk_created_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [index("app_organizations_name_idx").on(table.name)],
);

export const appOrganizationMemberships = pgTable(
  "app_organization_memberships",
  {
    clerkUserId: text("clerk_user_id").notNull().references(() => appUsers.clerkUserId, { onDelete: "cascade" }),
    clerkOrganizationId: text("clerk_organization_id").notNull().references(() => appOrganizations.clerkOrganizationId, { onDelete: "cascade" }),
    role: text("role").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.clerkUserId, table.clerkOrganizationId] }),
    index("app_memberships_org_idx").on(table.clerkOrganizationId),
  ],
);

export const onboardingProfiles = pgTable(
  "onboarding_profiles",
  {
    organizationId: text("organization_id").primaryKey(),
    userId: text("user_id").notNull(),
    companyWebsite: text("company_website"),
    companySize: text("company_size"),
    productType: text("product_type"),
    role: text("role").notNull(),
    goals: jsonb("goals").$type<string[]>().default([]).notNull(),
    feedbackSources: jsonb("feedback_sources").$type<string[]>().default([]).notNull(),
    firstProductArea: text("first_product_area"),
    startingAction: text("starting_action").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (table) => [
    index("onboarding_profiles_user_idx").on(table.userId),
    index("onboarding_profiles_completed_idx").on(table.completedAt),
  ],
);

export const appSubscriptions = pgTable(
  "app_subscriptions",
  {
    clerkSubscriptionItemId: text("clerk_subscription_item_id").primaryKey(),
    clerkUserId: text("clerk_user_id").references(() => appUsers.clerkUserId, { onDelete: "set null" }),
    clerkOrganizationId: text("clerk_organization_id").references(() => appOrganizations.clerkOrganizationId, { onDelete: "set null" }),
    payerEmail: text("payer_email"),
    planId: text("plan_id"),
    planName: text("plan_name").notNull(),
    planSlug: text("plan_slug"),
    interval: text("interval"),
    status: text("status").notNull(),
    amountCents: integer("amount_cents"),
    currency: text("currency"),
    lifetimePaidCents: integer("lifetime_paid_cents"),
    lifetimePaidCurrency: text("lifetime_paid_currency"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("app_subscriptions_user_idx").on(table.clerkUserId),
    index("app_subscriptions_org_idx").on(table.clerkOrganizationId),
    index("app_subscriptions_status_idx").on(table.status),
  ],
);

export const appPayments = pgTable(
  "app_payments",
  {
    clerkPaymentAttemptId: text("clerk_payment_attempt_id").primaryKey(),
    clerkUserId: text("clerk_user_id").references(() => appUsers.clerkUserId, { onDelete: "set null" }),
    clerkOrganizationId: text("clerk_organization_id").references(() => appOrganizations.clerkOrganizationId, { onDelete: "set null" }),
    payerEmail: text("payer_email"),
    status: text("status").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    amountUsdCents: integer("amount_usd_cents"),
    chargeType: text("charge_type"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("app_payments_user_idx").on(table.clerkUserId),
    index("app_payments_org_idx").on(table.clerkOrganizationId),
    index("app_payments_status_idx").on(table.status),
  ],
);

export const appWebhookEvents = pgTable(
  "app_webhook_events",
  {
    eventId: text("event_id").primaryKey(),
    eventType: text("event_type").notNull(),
    status: text("status").notNull().default("processing"),
    error: text("error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("app_webhook_events_status_idx").on(table.status)],
);

export const opportunities = pgTable(
  "opportunities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    title: text("title").notNull(),
    problemStatement: text("problem_statement").notNull(),
    summary: text("summary").notNull(),
    status: text("status").default("emerging").notNull(),
    attentionLevel: text("attention_level").default("medium").notNull(),
    inboxState: boolean("inbox_state").default(false).notNull(),
    surfacedReason: text("surfaced_reason"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    impactScore: real("impact_score").default(0).notNull(),
    impactFactors: jsonb("impact_factors").$type<OpportunityImpactFactors>().default({}).notNull(),
    trend: text("trend").default("steady").notNull(),
    totalArr: real("total_arr").default(0).notNull(),
    accountCount: integer("account_count").default(0).notNull(),
    feedbackCount: integer("feedback_count").default(0).notNull(),
    origin: text("origin").default("pipeline").notNull(),
    mergedIntoOpportunityId: uuid("merged_into_opportunity_id"),
    ...timestamps,
  },
  (table) => [
    index("opportunities_org_status_idx").on(table.organizationId, table.status),
    index("opportunities_org_impact_idx").on(table.organizationId, table.impactScore),
    index("opportunities_org_inbox_idx").on(table.organizationId, table.inboxState),
  ],
);

export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    feedbackText: text("feedback_text").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    customerName: text("customer_name").notNull(),
    company: text("company").notNull(),
    source: text("source").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    customerValue: text("customer_value"),
    notes: text("notes"),
    intakeMethod: text("intake_method").notNull(),
    externalSourceId: text("external_source_id"),
    accountId: uuid("account_id").references(() => customerAccounts.id, { onDelete: "set null" }),
    sourceDocumentId: uuid("source_document_id"),
    attentionDismissedAt: timestamp("attention_dismissed_at", { withTimezone: true }),
    analysisStatus: text("analysis_status").default("pending").notNull(),
    analysisError: text("analysis_error"),
    createdByUserId: text("created_by_user_id").notNull(),
    ...timestamps,
  },
  (table) => [
    index("feedback_org_occurred_idx").on(table.organizationId, table.occurredAt),
    index("feedback_org_analysis_idx").on(table.organizationId, table.analysisStatus),
  ],
);

export const customerAccounts = pgTable(
  "customer_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    arr: real("arr"),
    currency: text("currency"),
    segment: text("segment"),
    plan: text("plan"),
    externalCrmId: text("external_crm_id"),
    source: text("source").default("feedback").notNull(),
    ...timestamps,
  },
  (table) => [uniqueIndex("customer_accounts_org_name_unique").on(table.organizationId, table.normalizedName)],
);

export const sourceDocuments = pgTable(
  "source_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    title: text("title"),
    url: text("url"),
    contentHash: text("content_hash").notNull(),
    status: text("status").default("pending").notNull(),
    feedbackIds: jsonb("feedback_ids").$type<string[]>().default([]).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    error: text("error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [uniqueIndex("source_documents_org_provider_external_unique").on(table.organizationId, table.provider, table.externalId)],
);

export const productAreas = pgTable(
  "product_areas",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    createdByUserId: text("created_by_user_id").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("product_areas_org_name_unique").on(table.organizationId, table.name),
    index("product_areas_org_idx").on(table.organizationId),
  ],
);

export const productContextItems = pgTable(
  "product_context_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    status: text("status").default("active").notNull(),
    productAreaId: uuid("product_area_id").references(() => productAreas.id, { onDelete: "set null" }),
    source: text("source").default("manual").notNull(),
    externalId: text("external_id"),
    url: text("url"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    sourceCreatedAt: timestamp("source_created_at", { withTimezone: true }),
    sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
    processingStatus: text("processing_status").default("pending").notNull(),
    processingError: text("processing_error"),
    createdByUserId: text("created_by_user_id").notNull(),
    ...timestamps,
  },
  (table) => [
    index("product_context_items_org_type_idx").on(table.organizationId, table.type),
    index("product_context_items_area_idx").on(table.productAreaId),
    uniqueIndex("product_context_items_org_source_external_unique").on(table.organizationId, table.source, table.externalId),
  ],
);

export const productContextEmbeddings = pgTable(
  "product_context_embeddings",
  {
    itemId: uuid("item_id").primaryKey().references(() => productContextItems.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    modelId: text("model_id").notNull(),
    dimensions: integer("dimensions").notNull(),
    embedding: jsonb("embedding").$type<number[]>().notNull(),
    embeddingVector: vector("embedding_vector"),
    contentHash: text("content_hash"),
    dieRunId: uuid("die_run_id"),
    ...timestamps,
  },
  (table) => [index("product_context_embeddings_org_idx").on(table.organizationId)],
);

export const opportunityEmbeddings = pgTable(
  "opportunity_embeddings",
  {
    opportunityId: uuid("opportunity_id").primaryKey().references(() => opportunities.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    modelId: text("model_id").notNull(),
    dimensions: integer("dimensions").notNull(),
    embeddingVector: vector("embedding_vector").notNull(),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (table) => [index("opportunity_embeddings_org_idx").on(table.organizationId)],
);

export const groupingCorrections = pgTable(
  "grouping_corrections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    kind: text("kind").notNull(),
    feedbackId: uuid("feedback_id"),
    fromOpportunityId: uuid("from_opportunity_id"),
    toOpportunityId: uuid("to_opportunity_id"),
    toContextItemId: uuid("to_context_item_id"),
    reason: text("reason"),
    actorUserId: text("actor_user_id").notNull(),
    actorName: text("actor_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("grouping_corrections_org_created_idx").on(table.organizationId, table.createdAt)],
);

export const groupingExclusions = pgTable(
  "grouping_exclusions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "cascade" }),
    contextItemId: uuid("context_item_id").references(() => productContextItems.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("grouping_exclusions_feedback_idx").on(table.feedbackId),
    uniqueIndex("grouping_exclusions_feedback_opportunity_unique").on(table.feedbackId, table.opportunityId),
    uniqueIndex("grouping_exclusions_feedback_context_unique").on(table.feedbackId, table.contextItemId),
  ],
);

// A PM dismissed a decision card. The fingerprint captures the evidence at the time, so the card
// returns only when something material changes (more customers, a new report, a different pair).
export const decisionCardDismissals = pgTable(
  "decision_card_dismissals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    cardId: text("card_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    dismissedByUserId: text("dismissed_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("decision_card_dismissals_card_unique").on(table.organizationId, table.cardId)],
);

export const clusteringRuns = pgTable(
  "clustering_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    status: text("status").default("running").notNull(),
    stats: jsonb("stats").$type<Record<string, unknown>>().default({}).notNull(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [index("clustering_runs_org_started_idx").on(table.organizationId, table.startedAt)],
);

export const feedbackPipelineRuns = pgTable(
  "feedback_pipeline_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    status: text("status").default("pending").notNull(),
    currentStage: text("current_stage").default("queued").notNull(),
    attempt: integer("attempt").default(0).notNull(),
    context: jsonb("context").$type<FeedbackPipelineContext>().default({}).notNull(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("feedback_pipeline_org_status_idx").on(table.organizationId, table.status),
    index("feedback_pipeline_feedback_created_idx").on(table.feedbackId, table.createdAt),
  ],
);

export const dieMatchReviews = pgTable(
  "die_match_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    workflowId: uuid("workflow_id").notNull().references(() => feedbackPipelineRuns.id, { onDelete: "restrict" }),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "restrict" }),
    suggestedOpportunityId: uuid("suggested_opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
    suggestedContextItemId: uuid("suggested_context_item_id").references(() => productContextItems.id, { onDelete: "set null" }),
    suggestedCandidateType: text("suggested_candidate_type"),
    suggestedCandidateId: uuid("suggested_candidate_id"),
    matchConfidence: real("match_confidence").notNull(),
    verifierResult: jsonb("verifier_result").$type<Record<string, unknown>>().notNull(),
    uncertaintyExplanation: text("uncertainty_explanation").notNull(),
    supportingEvidence: jsonb("supporting_evidence").$type<DieMatchReviewEvidence>().default([]).notNull(),
    dieRunIds: jsonb("die_run_ids").$type<string[]>().default([]).notNull(),
    status: text("status").default("pending").notNull(),
    resolution: text("resolution"),
    rationale: text("rationale"),
    resolvedOpportunityId: uuid("resolved_opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
    resolvedContextItemId: uuid("resolved_context_item_id").references(() => productContextItems.id, { onDelete: "set null" }),
    resolvedByUserId: text("resolved_by_user_id"),
    resolvedByName: text("resolved_by_name"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("die_match_reviews_workflow_unique").on(table.workflowId),
    index("die_match_reviews_org_status_idx").on(table.organizationId, table.status),
    index("die_match_reviews_feedback_idx").on(table.feedbackId),
  ],
);

export const feedbackEmbeddings = pgTable(
  "feedback_embeddings",
  {
    feedbackId: uuid("feedback_id").primaryKey().references(() => feedback.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    modelId: text("model_id").notNull(),
    dimensions: integer("dimensions").notNull(),
    embedding: jsonb("embedding").$type<number[]>().notNull(),
    embeddingVector: vector("embedding_vector"),
    contentHash: text("content_hash"),
    dieRunId: uuid("die_run_id"),
    ...timestamps,
  },
  (table) => [index("feedback_embeddings_org_idx").on(table.organizationId)],
);

export const graphProjectionStates = pgTable(
  "graph_projection_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    contentHash: text("content_hash"),
    status: text("status").default("pending").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    lastError: text("last_error"),
    lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
    lastFailedAt: timestamp("last_failed_at", { withTimezone: true }),
    indexedAt: timestamp("indexed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("graph_projection_states_entity_unique").on(table.organizationId, table.entityType, table.entityId),
    index("graph_projection_states_org_status_idx").on(table.organizationId, table.status),
  ],
);

export const feedbackAnalyses = pgTable(
  "feedback_analyses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    productRelevant: boolean("product_relevant").notNull(),
    feedbackType: text("feedback_type").notNull(),
    sentiment: text("sentiment").notNull(),
    severity: text("severity").notNull(),
    urgency: text("urgency").notNull(),
    underlyingProblem: text("underlying_problem").notNull(),
    requestedOutcome: text("requested_outcome").notNull(),
    productArea: text("product_area").notNull(),
    confidence: real("confidence").notNull(),
    pmExplanation: text("pm_explanation").notNull(),
    relationshipKind: text("relationship_kind").default("none").notNull(),
    relationshipTargetId: uuid("relationship_target_id"),
    relationshipConfidence: real("relationship_confidence").default(0).notNull(),
    relationshipExplanation: text("relationship_explanation"),
    rawAnalysis: jsonb("raw_analysis").$type<Record<string, unknown>>().notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("feedback_analyses_feedback_unique").on(table.feedbackId),
    index("feedback_analyses_org_relevant_idx").on(table.organizationId, table.productRelevant),
  ],
);

export const opportunityFeedback = pgTable(
  "opportunity_feedback",
  {
    organizationId: text("organization_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    matchConfidence: real("match_confidence").notNull(),
    matchReason: text("match_reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.feedbackId] }),
    index("opportunity_feedback_org_idx").on(table.organizationId),
    index("opportunity_feedback_feedback_idx").on(table.feedbackId),
  ],
);

export const feedbackProductContext = pgTable(
  "feedback_product_context",
  {
    organizationId: text("organization_id").notNull(),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    contextItemId: uuid("context_item_id").notNull().references(() => productContextItems.id, { onDelete: "cascade" }),
    matchConfidence: real("match_confidence").notNull(),
    matchReason: text("match_reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.feedbackId, table.contextItemId] }),
    index("feedback_product_context_org_idx").on(table.organizationId),
    index("feedback_product_context_item_idx").on(table.contextItemId),
  ],
);

export const opportunityProductContext = pgTable(
  "opportunity_product_context",
  {
    organizationId: text("organization_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    contextItemId: uuid("context_item_id").notNull().references(() => productContextItems.id, { onDelete: "cascade" }),
    relationship: text("relationship").default("matches").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.opportunityId, table.contextItemId] }),
    index("opportunity_product_context_org_idx").on(table.organizationId),
  ],
);

export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(),
    externalWorkspaceId: text("external_workspace_id").notNull(),
    externalWorkspaceName: text("external_workspace_name").notNull(),
    encryptedAccessToken: text("encrypted_access_token"),
    accessTokenIv: text("access_token_iv"),
    accessTokenTag: text("access_token_tag"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    refreshTokenIv: text("refresh_token_iv"),
    refreshTokenTag: text("refresh_token_tag"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    scopes: jsonb("scopes").$type<string[]>().default([]).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    status: text("status").default("connected").notNull(),
    connectedByUserId: text("connected_by_user_id").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncStatus: text("last_sync_status"),
    lastSyncError: text("last_sync_error"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("integration_connections_org_provider_unique").on(table.organizationId, table.provider),
    index("integration_connections_provider_workspace_idx").on(table.provider, table.externalWorkspaceId),
  ],
);

export const integrationSyncRuns = pgTable("integration_sync_runs", {
  id: text("id").primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => integrationConnections.id),
  organizationId: text("organization_id").notNull(),
  status: text("status").default("pending").notNull(),
  result: jsonb("result").$type<Record<string, unknown>>().default({}).notNull(),
  ...timestamps,
});

export const integrationOauthStates = pgTable(
  "integration_oauth_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    provider: text("provider").notNull(),
    stateHash: text("state_hash").notNull(),
    encryptedCodeVerifier: text("encrypted_code_verifier").notNull(),
    verifierIv: text("verifier_iv").notNull(),
    verifierTag: text("verifier_tag").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("integration_oauth_states_hash_unique").on(table.stateHash),
    index("integration_oauth_states_org_provider_idx").on(table.organizationId, table.provider),
  ],
);

export const integrationWebhookEvents = pgTable(
  "integration_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").notNull(),
    deliveryId: text("delivery_id").notNull(),
    externalWorkspaceId: text("external_workspace_id"),
    eventType: text("event_type").notNull(),
    status: text("status").default("received").notNull(),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("integration_webhook_events_provider_delivery_unique").on(table.provider, table.deliveryId)],
);

export const externalWorkLinks = pgTable(
  "external_work_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    contextItemId: uuid("context_item_id").notNull().references(() => productContextItems.id, { onDelete: "restrict" }),
    externalId: text("external_id").notNull(),
    externalUrl: text("external_url").notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("external_work_links_entity_provider_unique").on(table.organizationId, table.provider, table.entityType, table.entityId),
    uniqueIndex("external_work_links_provider_external_unique").on(table.organizationId, table.provider, table.externalId),
  ],
);

// Everything Happy Morse created in another tool after a PM approved it: Linear/Jira tickets and Notion
// pages. One row per created item, so a retried or repeated send never creates duplicates.
export const externalPublications = pgTable(
  "external_publications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    // "parent", "child:<n>", or "page".
    itemKey: text("item_key").notNull(),
    status: text("status").default("creating").notNull(),
    title: text("title").notNull(),
    externalId: text("external_id"),
    externalKey: text("external_key"),
    url: text("url"),
    parentExternalId: text("parent_external_id"),
    contextItemId: uuid("context_item_id").references(() => productContextItems.id, { onDelete: "set null" }),
    error: text("error"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("external_publications_item_unique").on(table.organizationId, table.provider, table.entityType, table.entityId, table.itemKey),
    index("external_publications_entity_idx").on(table.organizationId, table.entityType, table.entityId),
  ],
);

export const externalActionRequests = pgTable(
  "external_action_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    status: text("status").default("processing").notNull(),
    approvedByUserId: text("approved_by_user_id").notNull(),
    error: text("error"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [uniqueIndex("external_action_requests_entity_action_unique").on(
    table.organizationId, table.provider, table.action, table.entityType, table.entityId,
  )],
);

export const productDecisions = pgTable(
  "product_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "restrict" }),
    decision: text("decision").notNull(),
    decisionMakerUserId: text("decision_maker_user_id").notNull(),
    decisionMakerName: text("decision_maker_name").notNull(),
    rationale: text("rationale").notNull(),
    reconsiderationType: text("reconsideration_type").default("none").notNull(),
    reconsiderationThreshold: integer("reconsideration_threshold"),
    reconsiderationDate: timestamp("reconsideration_date", { withTimezone: true }),
    reconsiderationCondition: text("reconsideration_condition"),
    evidenceSnapshot: jsonb("evidence_snapshot").$type<EvidenceSnapshot>().notNull(),
    needsReview: boolean("needs_review").default(false).notNull(),
    reviewReason: text("review_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("product_decisions_org_created_idx").on(table.organizationId, table.createdAt),
    index("product_decisions_opportunity_idx").on(table.opportunityId),
  ],
);

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    type: text("type").notNull(),
    status: text("status").default("draft").notNull(),
    currentVersion: integer("current_version").default(1).notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    approvedByUserId: text("approved_by_user_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    generationRunId: uuid("generation_run_id"),
    ...timestamps,
  },
  (table) => [
    index("artifacts_org_updated_idx").on(table.organizationId, table.updatedAt),
    index("artifacts_opportunity_idx").on(table.opportunityId),
    uniqueIndex("artifacts_generation_run_unique").on(table.generationRunId),
  ],
);

export const artifactVersions = pgTable(
  "artifact_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    artifactId: uuid("artifact_id").notNull().references(() => artifacts.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    revisionInstruction: text("revision_instruction"),
    createdByUserId: text("created_by_user_id").notNull(),
    createdByName: text("created_by_name").notNull(),
    generationType: text("generation_type").notNull(),
    generationRunId: uuid("generation_run_id"),
    citations: jsonb("citations").$type<Record<string, ArtifactCitation>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("artifact_versions_artifact_version_unique").on(table.artifactId, table.version),
    index("artifact_versions_org_idx").on(table.organizationId),
    uniqueIndex("artifact_versions_generation_run_unique").on(table.generationRunId),
  ],
);

export const diePrompts = pgTable(
  "die_prompts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    task: text("task").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    draftVersionId: uuid("draft_version_id"),
    productionVersionId: uuid("production_version_id"),
    ...timestamps,
  },
  (table) => [uniqueIndex("die_prompts_task_unique").on(table.task)],
);

export const diePromptVersions = pgTable(
  "die_prompt_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    promptId: uuid("prompt_id").notNull().references(() => diePrompts.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    status: text("status").default("draft").notNull(),
    changeNote: text("change_note").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("die_prompt_versions_prompt_version_unique").on(table.promptId, table.version),
    index("die_prompt_versions_prompt_created_idx").on(table.promptId, table.createdAt),
  ],
);

export const dieProviders = pgTable(
  "die_providers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    provider: text("provider").notNull(),
    encryptedApiKey: text("encrypted_api_key").notNull(),
    encryptionIv: text("encryption_iv").notNull(),
    encryptionTag: text("encryption_tag").notNull(),
    keyLastFour: text("key_last_four").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastTestStatus: text("last_test_status"),
    ...timestamps,
  },
  (table) => [uniqueIndex("die_providers_name_unique").on(table.name)],
);

export const dieModels = pgTable(
  "die_models",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerId: uuid("provider_id").notNull().references(() => dieProviders.id, { onDelete: "restrict" }),
    modelId: text("model_id").notNull(),
    displayName: text("display_name").notNull(),
    capabilities: jsonb("capabilities").$type<Array<"language" | "embedding">>().default([]).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    inputCostPerMillion: real("input_cost_per_million"),
    outputCostPerMillion: real("output_cost_per_million"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("die_models_provider_model_unique").on(table.providerId, table.modelId),
    index("die_models_provider_idx").on(table.providerId),
  ],
);

export const dieTaskRoutes = pgTable(
  "die_task_routes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    task: text("task").notNull(),
    primaryModelId: uuid("primary_model_id").references(() => dieModels.id, { onDelete: "set null" }),
    fallbackModelId: uuid("fallback_model_id").references(() => dieModels.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [uniqueIndex("die_task_routes_task_unique").on(table.task)],
);

export const diePolicies = pgTable(
  "die_policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    value: jsonb("value").$type<boolean | number | string>().notNull(),
    ...timestamps,
  },
  (table) => [uniqueIndex("die_policies_key_unique").on(table.key)],
);

export const dieRuns = pgTable(
  "die_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    task: text("task").notNull(),
    status: text("status").notNull(),
    promptVersionId: uuid("prompt_version_id").references(() => diePromptVersions.id, { onDelete: "set null" }),
    promptVersion: integer("prompt_version"),
    modelId: uuid("model_id").references(() => dieModels.id, { onDelete: "set null" }),
    modelName: text("model_name").notNull(),
    providerName: text("provider_name").notNull(),
    organizationId: text("organization_id"),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    workflowId: uuid("workflow_id").references(() => feedbackPipelineRuns.id, { onDelete: "set null" }),
    stage: text("stage"),
    inputHash: text("input_hash"),
    policyHash: text("policy_hash"),
    executionKey: text("execution_key"),
    modelConfigurationVersion: text("model_configuration_version"),
    executionKind: text("execution_kind").default("executed").notNull(),
    attemptNumber: integer("attempt_number").default(1).notNull(),
    reusedFromRunId: uuid("reused_from_run_id"),
    structuredInput: jsonb("structured_input").$type<unknown>().notNull(),
    structuredOutput: jsonb("structured_output").$type<unknown>(),
    confidence: real("confidence"),
    latencyMs: integer("latency_ms").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    totalTokens: integer("total_tokens"),
    estimatedCost: real("estimated_cost"),
    error: text("error"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("die_runs_task_created_idx").on(table.task, table.createdAt),
    index("die_runs_status_created_idx").on(table.status, table.createdAt),
    index("die_runs_entity_idx").on(table.entityType, table.entityId),
    index("die_runs_workflow_created_idx").on(table.workflowId, table.createdAt),
    index("die_runs_input_hash_idx").on(table.task, table.organizationId, table.entityType, table.entityId, table.inputHash),
    uniqueIndex("die_runs_active_execution_unique").on(table.executionKey)
      .where(sql`${table.executionKey} is not null and ${table.status} in ('processing', 'succeeded')`),
  ],
);

export const dieOwnerSessions = pgTable(
  "die_owner_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("die_owner_sessions_token_hash_unique").on(table.tokenHash),
    index("die_owner_sessions_expires_idx").on(table.expiresAt),
  ],
);

// Challenge before you decide: what the PM was shown before committing to a customer problem, the
// AI's counter-case (with its token use), and the PM's acknowledgment. Commit is refused until a
// challenge for the problem's current evidence has been acknowledged.
export const decisionChallenges = pgTable(
  "decision_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    evidenceFingerprint: text("evidence_fingerprint").notNull(),
    health: jsonb("health").$type<Record<string, unknown>>().notNull(),
    counterCase: jsonb("counter_case").$type<Record<string, unknown> | null>(),
    aiStatus: text("ai_status").notNull(),
    aiError: text("ai_error"),
    dieRunId: uuid("die_run_id"),
    model: text("model"),
    provider: text("provider"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    reused: boolean("reused").default(false).notNull(),
    acknowledgedByUserId: text("acknowledged_by_user_id"),
    acknowledgedByName: text("acknowledged_by_name"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    decisionId: uuid("decision_id").references(() => productDecisions.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("decision_challenges_opportunity_idx").on(table.organizationId, table.opportunityId, table.createdAt),
    check("decision_challenges_ai_status_check", sql`${table.aiStatus} in ('ok', 'unavailable', 'skipped')`),
  ],
);

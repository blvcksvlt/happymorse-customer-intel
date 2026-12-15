CREATE TABLE IF NOT EXISTS "app_users" (
  "clerk_user_id" text PRIMARY KEY NOT NULL,
  "primary_email" text NOT NULL,
  "first_name" text DEFAULT '' NOT NULL,
  "last_name" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "signed_up_at" timestamp with time zone NOT NULL,
  "last_access_at" timestamp with time zone,
  "clerk_updated_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "app_users_status_check" CHECK ("status" IN ('active', 'blocked', 'deleted'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_users_email_idx" ON "app_users" ("primary_email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_users_status_idx" ON "app_users" ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_users_last_access_idx" ON "app_users" ("last_access_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_organizations" (
  "clerk_organization_id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "slug" text,
  "clerk_created_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_organizations_name_idx" ON "app_organizations" ("name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_organization_memberships" (
  "clerk_user_id" text NOT NULL REFERENCES "app_users"("clerk_user_id") ON DELETE cascade,
  "clerk_organization_id" text NOT NULL REFERENCES "app_organizations"("clerk_organization_id") ON DELETE cascade,
  "role" text NOT NULL,
  "joined_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "app_organization_memberships_pk" PRIMARY KEY("clerk_user_id", "clerk_organization_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_memberships_org_idx" ON "app_organization_memberships" ("clerk_organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_subscriptions" (
  "clerk_subscription_item_id" text PRIMARY KEY NOT NULL,
  "clerk_user_id" text REFERENCES "app_users"("clerk_user_id") ON DELETE set null,
  "clerk_organization_id" text REFERENCES "app_organizations"("clerk_organization_id") ON DELETE set null,
  "payer_email" text,
  "plan_id" text,
  "plan_name" text NOT NULL,
  "plan_slug" text,
  "interval" text,
  "status" text NOT NULL,
  "amount_cents" integer,
  "currency" text,
  "lifetime_paid_cents" integer,
  "lifetime_paid_currency" text,
  "period_start" timestamp with time zone,
  "period_end" timestamp with time zone,
  "canceled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_subscriptions_user_idx" ON "app_subscriptions" ("clerk_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_subscriptions_org_idx" ON "app_subscriptions" ("clerk_organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_subscriptions_status_idx" ON "app_subscriptions" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_payments" (
  "clerk_payment_attempt_id" text PRIMARY KEY NOT NULL,
  "clerk_user_id" text REFERENCES "app_users"("clerk_user_id") ON DELETE set null,
  "clerk_organization_id" text REFERENCES "app_organizations"("clerk_organization_id") ON DELETE set null,
  "payer_email" text,
  "status" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" text NOT NULL,
  "amount_usd_cents" integer,
  "charge_type" text,
  "paid_at" timestamp with time zone,
  "failed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_payments_user_idx" ON "app_payments" ("clerk_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_payments_org_idx" ON "app_payments" ("clerk_organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_payments_status_idx" ON "app_payments" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_webhook_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "event_type" text NOT NULL,
  "status" text DEFAULT 'processing' NOT NULL,
  "error" text,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_webhook_events_status_idx" ON "app_webhook_events" ("status");

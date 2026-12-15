CREATE TABLE IF NOT EXISTS "onboarding_profiles" (
  "organization_id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "company_website" text,
  "company_size" text,
  "product_type" text,
  "role" text NOT NULL,
  "goals" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "feedback_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "first_product_area" text,
  "starting_action" text NOT NULL,
  "completed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_profiles_user_idx" ON "onboarding_profiles" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_profiles_completed_idx" ON "onboarding_profiles" ("completed_at");

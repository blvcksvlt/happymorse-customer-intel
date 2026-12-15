ALTER TABLE "app_users" ADD COLUMN IF NOT EXISTS "invite_code" text;
--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN IF NOT EXISTS "access_granted_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "app_users" SET "access_granted_at" = COALESCE("access_granted_at", now());
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_users_invite_code_idx" ON "app_users" ("invite_code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invite_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "status" text DEFAULT 'unused' NOT NULL,
  "used_by_user_id" text REFERENCES "app_users"("clerk_user_id") ON DELETE set null,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "invite_codes_status_check" CHECK ("status" IN ('unused', 'used')),
  CONSTRAINT "invite_codes_format_check" CHECK ("code" ~ '^HM-[A-Z0-9]{6}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invite_codes_code_unique" ON "invite_codes" ("code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invite_codes_status_idx" ON "invite_codes" ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invite_codes_used_by_idx" ON "invite_codes" ("used_by_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invite_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "clerk_user_id" text NOT NULL REFERENCES "app_users"("clerk_user_id") ON DELETE cascade,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "company_name" text NOT NULL,
  "company_website" text NOT NULL,
  "team_size" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "invite_requests_status_check" CHECK ("status" IN ('pending', 'approved', 'declined')),
  CONSTRAINT "invite_requests_team_size_check" CHECK ("team_size" IN ('1-10', '11-50', '51-200', '201-1000', '1000+'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invite_requests_user_unique" ON "invite_requests" ("clerk_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invite_requests_status_idx" ON "invite_requests" ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invite_requests_email_idx" ON "invite_requests" ("email");

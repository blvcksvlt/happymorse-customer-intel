-- "Send me an invite code" on the landing page saves an email-only invite request, before the
-- person has an account: the account and team details become optional.
ALTER TABLE "invite_requests" ALTER COLUMN "clerk_user_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "invite_requests" ALTER COLUMN "name" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "invite_requests" ALTER COLUMN "company_name" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "invite_requests" ALTER COLUMN "company_website" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "invite_requests" ALTER COLUMN "team_size" DROP NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invite_requests_website_email_unique" ON "invite_requests" ("email") WHERE "clerk_user_id" IS NULL;

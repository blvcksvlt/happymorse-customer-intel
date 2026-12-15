-- The Postgres job queue that replaces Inngest for the Rust backend. Workers claim jobs with
-- FOR UPDATE SKIP LOCKED, hold a lease they renew while working, and retry with backoff. A
-- concurrency key lets at most one job per key run at once (one pipeline per workspace), an
-- idempotency key makes enqueueing the same work twice a no-op, and a debounce key collapses
-- repeated requests into one queued job that runs after the last request.
CREATE TABLE IF NOT EXISTS "background_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "organization_id" text,
  "idempotency_key" text,
  "concurrency_key" text,
  "debounce_key" text,
  "status" text DEFAULT 'queued' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "run_at" timestamp with time zone DEFAULT now() NOT NULL,
  "locked_by" text,
  "locked_until" timestamp with time zone,
  "last_error" text,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "background_jobs_status_check" CHECK ("status" in ('queued', 'running', 'succeeded', 'failed')),
  CONSTRAINT "background_jobs_attempts_check" CHECK ("max_attempts" >= 1 AND "attempts" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "background_jobs_idempotency_unique" ON "background_jobs" ("idempotency_key") WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "background_jobs_debounce_unique" ON "background_jobs" ("debounce_key") WHERE "debounce_key" IS NOT NULL AND "status" = 'queued';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "background_jobs_one_running_unique" ON "background_jobs" ("concurrency_key") WHERE "concurrency_key" IS NOT NULL AND "status" = 'running';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "background_jobs_due_idx" ON "background_jobs" ("run_at") WHERE "status" = 'queued';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "background_jobs_lease_idx" ON "background_jobs" ("locked_until") WHERE "status" = 'running';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "background_jobs_finished_idx" ON "background_jobs" ("finished_at") WHERE "finished_at" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "background_jobs_organization_idx" ON "background_jobs" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_schedules" (
  "name" text PRIMARY KEY NOT NULL,
  "cron" text NOT NULL,
  "next_run_at" timestamp with time zone NOT NULL,
  "last_run_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "background_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "background_jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "background_jobs";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "background_jobs" USING (current_setting('app.is_admin', true) = 'true' OR organization_id = nullif(current_setting('app.organization_id', true), '')) WITH CHECK (current_setting('app.is_admin', true) = 'true' OR organization_id = nullif(current_setting('app.organization_id', true), ''));
--> statement-breakpoint
ALTER TABLE "job_schedules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "job_schedules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS admin_only ON "job_schedules";
--> statement-breakpoint
CREATE POLICY admin_only ON "job_schedules" USING (current_setting('app.is_admin', true) = 'true') WITH CHECK (current_setting('app.is_admin', true) = 'true');

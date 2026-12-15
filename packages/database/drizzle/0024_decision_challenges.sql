-- Challenge before you decide: the evidence-health checks and AI counter-case shown to the PM before
-- Commit, the tokens it used, and the PM's acknowledgment. Rows are tenant-scoped like every other
-- product table.
CREATE TABLE IF NOT EXISTS "decision_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "opportunity_id" uuid NOT NULL REFERENCES "opportunities"("id") ON DELETE cascade,
  "evidence_fingerprint" text NOT NULL,
  "health" jsonb NOT NULL,
  "counter_case" jsonb,
  "ai_status" text NOT NULL,
  "ai_error" text,
  "die_run_id" uuid,
  "model" text,
  "provider" text,
  "input_tokens" integer,
  "output_tokens" integer,
  "reused" boolean DEFAULT false NOT NULL,
  "acknowledged_by_user_id" text,
  "acknowledged_by_name" text,
  "acknowledged_at" timestamp with time zone,
  "decision_id" uuid REFERENCES "product_decisions"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "decision_challenges_ai_status_check" CHECK ("ai_status" in ('ok', 'unavailable', 'skipped'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decision_challenges_opportunity_idx" ON "decision_challenges" ("organization_id", "opportunity_id", "created_at");
--> statement-breakpoint
ALTER TABLE "decision_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "decision_challenges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "decision_challenges";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "decision_challenges" USING (current_setting('app.is_admin', true) = 'true' OR organization_id = nullif(current_setting('app.organization_id', true), '')) WITH CHECK (current_setting('app.is_admin', true) = 'true' OR organization_id = nullif(current_setting('app.organization_id', true), ''));

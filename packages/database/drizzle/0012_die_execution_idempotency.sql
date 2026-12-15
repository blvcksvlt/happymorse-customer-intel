ALTER TABLE "die_runs" ADD COLUMN "input_hash" text;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "policy_hash" text;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "execution_key" text;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "model_configuration_version" text;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "execution_kind" text DEFAULT 'executed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "attempt_number" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "reused_from_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "completed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "generation_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD COLUMN "generation_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "feedback_embeddings" ADD COLUMN "die_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "product_context_embeddings" ADD COLUMN "die_run_id" uuid;
--> statement-breakpoint
UPDATE "die_runs" SET "completed_at" = "created_at" WHERE "completed_at" IS NULL AND "status" IN ('succeeded', 'failed', 'cancelled');
--> statement-breakpoint
CREATE INDEX "die_runs_input_hash_idx" ON "die_runs" USING btree ("task", "organization_id", "entity_type", "entity_id", "input_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_runs_active_execution_unique" ON "die_runs" USING btree ("execution_key") WHERE "execution_key" is not null and "status" in ('processing', 'succeeded');
--> statement-breakpoint
CREATE UNIQUE INDEX "artifacts_generation_run_unique" ON "artifacts" USING btree ("generation_run_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_versions_generation_run_unique" ON "artifact_versions" USING btree ("generation_run_id");

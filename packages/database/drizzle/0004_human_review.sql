CREATE TABLE "die_match_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"workflow_id" uuid NOT NULL,
	"feedback_id" uuid NOT NULL,
	"suggested_opportunity_id" uuid,
	"suggested_candidate_type" text,
	"suggested_candidate_id" uuid,
	"match_confidence" real NOT NULL,
	"verifier_result" jsonb NOT NULL,
	"uncertainty_explanation" text NOT NULL,
	"supporting_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"die_run_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolution" text,
	"rationale" text,
	"resolved_opportunity_id" uuid,
	"resolved_by_user_id" text,
	"resolved_by_name" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_workflow_id_feedback_pipeline_runs_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."feedback_pipeline_runs"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_suggested_opportunity_id_opportunities_id_fk" FOREIGN KEY ("suggested_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_resolved_opportunity_id_opportunities_id_fk" FOREIGN KEY ("resolved_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "die_match_reviews_workflow_unique" ON "die_match_reviews" USING btree ("workflow_id");
--> statement-breakpoint
CREATE INDEX "die_match_reviews_org_status_idx" ON "die_match_reviews" USING btree ("organization_id","status");
--> statement-breakpoint
CREATE INDEX "die_match_reviews_feedback_idx" ON "die_match_reviews" USING btree ("feedback_id");

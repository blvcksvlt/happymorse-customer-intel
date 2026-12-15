CREATE TABLE "artifact_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"artifact_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"revision_instruction" text,
	"created_by_user_id" text NOT NULL,
	"created_by_name" text NOT NULL,
	"generation_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"feedback_text" text NOT NULL,
	"customer_name" text NOT NULL,
	"company" text NOT NULL,
	"source" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"customer_value" text,
	"notes" text,
	"intake_method" text NOT NULL,
	"external_source_id" text,
	"analysis_status" text DEFAULT 'pending' NOT NULL,
	"analysis_error" text,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"feedback_id" uuid NOT NULL,
	"product_relevant" boolean NOT NULL,
	"feedback_type" text NOT NULL,
	"sentiment" text NOT NULL,
	"severity" text NOT NULL,
	"urgency" text NOT NULL,
	"underlying_problem" text NOT NULL,
	"requested_outcome" text NOT NULL,
	"product_area" text NOT NULL,
	"confidence" real NOT NULL,
	"pm_explanation" text NOT NULL,
	"relationship_kind" text DEFAULT 'none' NOT NULL,
	"relationship_target_id" uuid,
	"relationship_confidence" real DEFAULT 0 NOT NULL,
	"relationship_explanation" text,
	"raw_analysis" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"title" text NOT NULL,
	"problem_statement" text NOT NULL,
	"summary" text NOT NULL,
	"status" text DEFAULT 'emerging' NOT NULL,
	"attention_level" text DEFAULT 'medium' NOT NULL,
	"inbox_state" boolean DEFAULT false NOT NULL,
	"surfaced_reason" text,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunity_feedback" (
	"organization_id" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"feedback_id" uuid NOT NULL,
	"match_confidence" real NOT NULL,
	"match_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_feedback_opportunity_id_feedback_id_pk" PRIMARY KEY("opportunity_id","feedback_id")
);
--> statement-breakpoint
CREATE TABLE "product_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"decision_maker_user_id" text NOT NULL,
	"decision_maker_name" text NOT NULL,
	"rationale" text NOT NULL,
	"reconsideration_type" text DEFAULT 'none' NOT NULL,
	"reconsideration_threshold" integer,
	"reconsideration_date" timestamp with time zone,
	"reconsideration_condition" text,
	"evidence_snapshot" jsonb NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"review_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_analyses" ADD CONSTRAINT "feedback_analyses_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_feedback" ADD CONSTRAINT "opportunity_feedback_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_feedback" ADD CONSTRAINT "opportunity_feedback_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_decisions" ADD CONSTRAINT "product_decisions_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_versions_artifact_version_unique" ON "artifact_versions" USING btree ("artifact_id","version");--> statement-breakpoint
CREATE INDEX "artifact_versions_org_idx" ON "artifact_versions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "artifacts_org_updated_idx" ON "artifacts" USING btree ("organization_id","updated_at");--> statement-breakpoint
CREATE INDEX "artifacts_opportunity_idx" ON "artifacts" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "feedback_org_occurred_idx" ON "feedback" USING btree ("organization_id","occurred_at");--> statement-breakpoint
CREATE INDEX "feedback_org_analysis_idx" ON "feedback" USING btree ("organization_id","analysis_status");--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_analyses_feedback_unique" ON "feedback_analyses" USING btree ("feedback_id");--> statement-breakpoint
CREATE INDEX "feedback_analyses_org_relevant_idx" ON "feedback_analyses" USING btree ("organization_id","product_relevant");--> statement-breakpoint
CREATE INDEX "opportunities_org_status_idx" ON "opportunities" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "opportunities_org_inbox_idx" ON "opportunities" USING btree ("organization_id","inbox_state");--> statement-breakpoint
CREATE INDEX "opportunity_feedback_org_idx" ON "opportunity_feedback" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "opportunity_feedback_feedback_idx" ON "opportunity_feedback" USING btree ("feedback_id");--> statement-breakpoint
CREATE INDEX "product_decisions_org_created_idx" ON "product_decisions" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "product_decisions_opportunity_idx" ON "product_decisions" USING btree ("opportunity_id");
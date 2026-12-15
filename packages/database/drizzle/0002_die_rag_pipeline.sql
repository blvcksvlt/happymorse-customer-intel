CREATE TABLE "feedback_pipeline_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"feedback_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_stage" text DEFAULT 'queued' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_embeddings" (
	"feedback_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"model_id" text NOT NULL,
	"dimensions" integer NOT NULL,
	"embedding" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedback_pipeline_runs" ADD CONSTRAINT "feedback_pipeline_runs_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "feedback_embeddings" ADD CONSTRAINT "feedback_embeddings_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "workflow_id" uuid;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD COLUMN "stage" text;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD CONSTRAINT "die_runs_workflow_id_feedback_pipeline_runs_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."feedback_pipeline_runs"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "feedback_pipeline_org_status_idx" ON "feedback_pipeline_runs" USING btree ("organization_id","status");
--> statement-breakpoint
CREATE INDEX "feedback_pipeline_feedback_created_idx" ON "feedback_pipeline_runs" USING btree ("feedback_id","created_at");
--> statement-breakpoint
CREATE INDEX "feedback_embeddings_org_idx" ON "feedback_embeddings" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "die_runs_workflow_created_idx" ON "die_runs" USING btree ("workflow_id","created_at");
--> statement-breakpoint
INSERT INTO "die_task_routes" ("task", "primary_model_id", "fallback_model_id")
SELECT tasks.task, legacy.primary_model_id, NULL
FROM "die_task_routes" legacy
CROSS JOIN (VALUES
	('feedback.relevance'),
	('feedback.problem_extraction'),
	('feedback.outcome_extraction'),
	('feedback.severity'),
	('feedback.urgency'),
	('feedback.related_match'),
	('opportunity.match'),
	('feature.match'),
	('work_item.match'),
	('product_memory.interpretation'),
	('feedback_match.verify'),
	('opportunity_match.verify'),
	('work_item_match.verify'),
	('opportunity.synthesis'),
	('opportunity.recommendation'),
	('attention.explanation')
) AS tasks(task)
WHERE legacy.task = 'feedback.analysis' AND legacy.primary_model_id IS NOT NULL
ON CONFLICT ("task") DO NOTHING;

ALTER TABLE "feedback_embeddings" ADD COLUMN "content_hash" text;
--> statement-breakpoint
ALTER TABLE "product_context_embeddings" ADD COLUMN "content_hash" text;
--> statement-breakpoint
CREATE TABLE "graph_projection_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"content_hash" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_attempted_at" timestamp with time zone,
	"last_failed_at" timestamp with time zone,
	"indexed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "graph_projection_states_entity_unique" ON "graph_projection_states" USING btree ("organization_id","entity_type","entity_id");
--> statement-breakpoint
CREATE INDEX "graph_projection_states_org_status_idx" ON "graph_projection_states" USING btree ("organization_id","status");

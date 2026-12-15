-- 0010 gained these columns after some databases had already applied it, so they were never created there.
ALTER TABLE "feedback_embeddings" ADD COLUMN IF NOT EXISTS "content_hash" text;
--> statement-breakpoint
ALTER TABLE "product_context_embeddings" ADD COLUMN IF NOT EXISTS "content_hash" text;
--> statement-breakpoint
ALTER TABLE "graph_projection_states" ADD COLUMN IF NOT EXISTS "content_hash" text;

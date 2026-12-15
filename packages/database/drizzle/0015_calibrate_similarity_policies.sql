-- The first thresholds assumed higher cosine scores than OpenAI text-embedding-3 produces (related reports
-- typically score 0.5–0.75), so almost nothing was nominated. Only values still at the old defaults change;
-- thresholds a workspace admin tuned in DIE Console are kept.
UPDATE "die_policies" SET "value" = '0.5'::jsonb, "description" = 'Minimum cosine similarity (pgvector) before a candidate is sent to AI matching. Similarity only nominates candidates; AI matching and the verifier decide. Calibrated for OpenAI text-embedding-3 models, where related reports usually score 0.5–0.75.', "updated_at" = now()
WHERE "key" = 'retrieval.semantic_similarity_threshold' AND "value" = '0.72'::jsonb;
--> statement-breakpoint
UPDATE "die_policies" SET "value" = '0.55'::jsonb, "updated_at" = now()
WHERE "key" = 'clustering.similarity_threshold' AND "value" = '0.78'::jsonb;
--> statement-breakpoint
UPDATE "die_policies" SET "value" = '0.5'::jsonb, "updated_at" = now()
WHERE "key" = 'clustering.attach_similarity' AND "value" = '0.8'::jsonb;

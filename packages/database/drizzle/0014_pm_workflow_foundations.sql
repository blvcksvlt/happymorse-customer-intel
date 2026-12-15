-- Similarity search moves into PostgreSQL (pgvector). Embeddings stay in their jsonb columns as the
-- canonical copy; vector columns are backfilled from them and indexed per dimension.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
ALTER TABLE "feedback_embeddings" ADD COLUMN IF NOT EXISTS "embedding_vector" vector;
--> statement-breakpoint
ALTER TABLE "product_context_embeddings" ADD COLUMN IF NOT EXISTS "embedding_vector" vector;
--> statement-breakpoint
UPDATE "feedback_embeddings" SET "embedding_vector" = ("embedding"::text)::vector WHERE "embedding_vector" IS NULL;
--> statement-breakpoint
UPDATE "product_context_embeddings" SET "embedding_vector" = ("embedding"::text)::vector WHERE "embedding_vector" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_embeddings_vector_1536_idx" ON "feedback_embeddings"
  USING hnsw (("embedding_vector"::vector(1536)) vector_cosine_ops) WHERE "dimensions" = 1536;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_context_embeddings_vector_1536_idx" ON "product_context_embeddings"
  USING hnsw (("embedding_vector"::vector(1536)) vector_cosine_ops) WHERE "dimensions" = 1536;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "opportunity_embeddings" (
  "opportunity_id" uuid PRIMARY KEY NOT NULL REFERENCES "opportunities"("id") ON DELETE cascade,
  "organization_id" text NOT NULL,
  "model_id" text NOT NULL,
  "dimensions" integer NOT NULL,
  "embedding_vector" vector NOT NULL,
  "content_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunity_embeddings_org_idx" ON "opportunity_embeddings" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunity_embeddings_vector_1536_idx" ON "opportunity_embeddings"
  USING hnsw (("embedding_vector"::vector(1536)) vector_cosine_ops) WHERE "dimensions" = 1536;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "customer_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "arr" real,
  "currency" text,
  "segment" text,
  "plan" text,
  "external_crm_id" text,
  "source" text DEFAULT 'feedback' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_accounts_org_name_unique" ON "customer_accounts" ("organization_id", "normalized_name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "source_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "provider" text NOT NULL,
  "external_id" text NOT NULL,
  "title" text,
  "url" text,
  "content_hash" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "feedback_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "source_documents_org_provider_external_unique" ON "source_documents" ("organization_id", "provider", "external_id");
--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "account_id" uuid REFERENCES "customer_accounts"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "source_document_id" uuid;
--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "attention_dismissed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "impact_score" real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "impact_factors" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "trend" text DEFAULT 'steady' NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "total_arr" real DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "account_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "feedback_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "origin" text DEFAULT 'pipeline' NOT NULL;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "merged_into_opportunity_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_org_impact_idx" ON "opportunities" ("organization_id", "impact_score");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "grouping_corrections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "kind" text NOT NULL,
  "feedback_id" uuid,
  "from_opportunity_id" uuid,
  "to_opportunity_id" uuid,
  "to_context_item_id" uuid,
  "reason" text,
  "actor_user_id" text NOT NULL,
  "actor_name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "grouping_corrections_org_created_idx" ON "grouping_corrections" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "grouping_exclusions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "feedback_id" uuid NOT NULL REFERENCES "feedback"("id") ON DELETE cascade,
  "opportunity_id" uuid REFERENCES "opportunities"("id") ON DELETE cascade,
  "context_item_id" uuid REFERENCES "product_context_items"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "grouping_exclusions_feedback_idx" ON "grouping_exclusions" ("feedback_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "grouping_exclusions_feedback_opportunity_unique" ON "grouping_exclusions" ("feedback_id", "opportunity_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "grouping_exclusions_feedback_context_unique" ON "grouping_exclusions" ("feedback_id", "context_item_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clustering_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clustering_runs_org_started_idx" ON "clustering_runs" ("organization_id", "started_at");
--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD COLUMN IF NOT EXISTS "citations" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
-- Backfill structured accounts from existing feedback. Free-text values such as
-- "Enterprise · $140k ARR" become an ARR number, currency, and segment.
WITH parsed AS (
  SELECT
    f.organization_id,
    f.company,
    lower(regexp_replace(trim(f.company), '\s+', ' ', 'g')) AS normalized_name,
    f.occurred_at,
    replace(coalesce(f.customer_value, ''), ',', '') AS value
  FROM "feedback" f
  WHERE trim(f.company) <> ''
), amounts AS (
  SELECT *,
    substring(value from '([0-9]+(?:\.[0-9]+)?)\s*[kKmM]?') AS number_text,
    lower(substring(value from '[0-9]+(?:\.[0-9]+)?\s*([kKmM])')) AS suffix,
    CASE WHEN value ~ '\$' THEN 'USD' WHEN value ~ '€' THEN 'EUR' WHEN value ~ '£' THEN 'GBP' END AS currency,
    CASE
      WHEN value ~* 'enterprise' THEN 'Enterprise'
      WHEN value ~* 'mid[- ]?market' THEN 'Mid-market'
      WHEN value ~* '(^|[^a-z])smb([^a-z]|$)|small business' THEN 'SMB'
      WHEN value ~* 'startup' THEN 'Startup'
    END AS segment,
    value ~* 'mrr' AS monthly,
    (value ~* '(arr|mrr|\$|€|£)' OR value ~* '[0-9]\s*[km]([^a-z]|$)') AS looks_monetary
  FROM parsed
), valued AS (
  SELECT *,
    CASE
      WHEN number_text IS NULL OR NOT (looks_monetary OR number_text::numeric >= 100) THEN NULL
      ELSE number_text::numeric
        * CASE suffix WHEN 'k' THEN 1000 WHEN 'm' THEN 1000000 ELSE 1 END
        * CASE WHEN monthly THEN 12 ELSE 1 END
    END AS arr
  FROM amounts
), latest AS (
  SELECT DISTINCT ON (organization_id, normalized_name)
    organization_id, company, normalized_name,
    max(arr) OVER (PARTITION BY organization_id, normalized_name) AS arr,
    first_value(currency) OVER (PARTITION BY organization_id, normalized_name ORDER BY (currency IS NULL), occurred_at DESC) AS currency,
    first_value(segment) OVER (PARTITION BY organization_id, normalized_name ORDER BY (segment IS NULL), occurred_at DESC) AS segment
  FROM valued
  ORDER BY organization_id, normalized_name, occurred_at DESC
)
INSERT INTO "customer_accounts" ("organization_id", "name", "normalized_name", "arr", "currency", "segment", "source")
SELECT organization_id, company, normalized_name, arr, currency, segment, 'backfill' FROM latest
ON CONFLICT ("organization_id", "normalized_name") DO NOTHING;
--> statement-breakpoint
UPDATE "feedback" f SET "account_id" = a."id"
FROM "customer_accounts" a
WHERE f."account_id" IS NULL
  AND a."organization_id" = f."organization_id"
  AND a."normalized_name" = lower(regexp_replace(trim(f."company"), '\s+', ' ', 'g'));

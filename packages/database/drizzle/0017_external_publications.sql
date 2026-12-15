CREATE TABLE IF NOT EXISTS "external_publications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "provider" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "item_key" text NOT NULL,
  "status" text DEFAULT 'creating' NOT NULL,
  "title" text NOT NULL,
  "external_id" text,
  "external_key" text,
  "url" text,
  "parent_external_id" text,
  "context_item_id" uuid REFERENCES "product_context_items"("id") ON DELETE set null,
  "error" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by_user_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "external_publications_item_unique" ON "external_publications" ("organization_id", "provider", "entity_type", "entity_id", "item_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "external_publications_entity_idx" ON "external_publications" ("organization_id", "entity_type", "entity_id");

CREATE TABLE "product_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_context_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"product_area_id" uuid,
	"source" text DEFAULT 'manual' NOT NULL,
	"external_id" text,
	"url" text,
	"source_created_at" timestamp with time zone,
	"source_updated_at" timestamp with time zone,
	"processing_status" text DEFAULT 'pending' NOT NULL,
	"processing_error" text,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_context_embeddings" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"model_id" text NOT NULL,
	"dimensions" integer NOT NULL,
	"embedding" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_product_context" (
	"organization_id" text NOT NULL,
	"feedback_id" uuid NOT NULL,
	"context_item_id" uuid NOT NULL,
	"match_confidence" real NOT NULL,
	"match_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_product_context_feedback_id_context_item_id_pk" PRIMARY KEY("feedback_id","context_item_id")
);
--> statement-breakpoint
CREATE TABLE "opportunity_product_context" (
	"organization_id" text NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"context_item_id" uuid NOT NULL,
	"relationship" text DEFAULT 'matches' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_product_context_opportunity_id_context_item_id_pk" PRIMARY KEY("opportunity_id","context_item_id")
);
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD COLUMN "suggested_context_item_id" uuid;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD COLUMN "resolved_context_item_id" uuid;
--> statement-breakpoint
ALTER TABLE "product_context_items" ADD CONSTRAINT "product_context_items_product_area_id_product_areas_id_fk" FOREIGN KEY ("product_area_id") REFERENCES "public"."product_areas"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "product_context_embeddings" ADD CONSTRAINT "product_context_embeddings_item_id_product_context_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."product_context_items"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "feedback_product_context" ADD CONSTRAINT "feedback_product_context_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "feedback_product_context" ADD CONSTRAINT "feedback_product_context_context_item_id_product_context_items_id_fk" FOREIGN KEY ("context_item_id") REFERENCES "public"."product_context_items"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "opportunity_product_context" ADD CONSTRAINT "opportunity_product_context_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "opportunity_product_context" ADD CONSTRAINT "opportunity_product_context_context_item_id_product_context_items_id_fk" FOREIGN KEY ("context_item_id") REFERENCES "public"."product_context_items"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_suggested_context_item_id_product_context_items_id_fk" FOREIGN KEY ("suggested_context_item_id") REFERENCES "public"."product_context_items"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_match_reviews" ADD CONSTRAINT "die_match_reviews_resolved_context_item_id_product_context_items_id_fk" FOREIGN KEY ("resolved_context_item_id") REFERENCES "public"."product_context_items"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "product_areas_org_name_unique" ON "product_areas" USING btree ("organization_id","name");
--> statement-breakpoint
CREATE INDEX "product_areas_org_idx" ON "product_areas" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "product_context_items_org_type_idx" ON "product_context_items" USING btree ("organization_id","type");
--> statement-breakpoint
CREATE INDEX "product_context_items_area_idx" ON "product_context_items" USING btree ("product_area_id");
--> statement-breakpoint
CREATE INDEX "product_context_embeddings_org_idx" ON "product_context_embeddings" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "feedback_product_context_org_idx" ON "feedback_product_context" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "feedback_product_context_item_idx" ON "feedback_product_context" USING btree ("context_item_id");
--> statement-breakpoint
CREATE INDEX "opportunity_product_context_org_idx" ON "opportunity_product_context" USING btree ("organization_id");
--> statement-breakpoint
DO $$
DECLARE
  prompt_record uuid;
  next_version integer;
  new_version uuid;
BEGIN
  SELECT p.id INTO prompt_record
  FROM die_prompts p
  INNER JOIN die_prompt_versions v ON v.id = p.production_version_id
  WHERE p.task = 'feedback.matching'
    AND v.content = 'Choose at most one supplied candidate: either feedback describing the same underlying problem, workflow, and desired outcome, or an existing Opportunity representing that same problem. Prefer an existing Opportunity when both candidate types are equally well supported. Shared keywords or a broad product area are insufficient. Never broaden an Opportunity to absorb adjacent feedback. Use only candidate IDs and candidate types supplied in the bounded context. Return null candidateType and candidateId when evidence is insufficient.'
  LIMIT 1;

  IF prompt_record IS NOT NULL THEN
    SELECT coalesce(max(version), 0) + 1 INTO next_version FROM die_prompt_versions WHERE prompt_id = prompt_record;
    INSERT INTO die_prompt_versions (prompt_id, version, content, status, change_note, created_by, published_at)
    VALUES (
      prompt_record,
      next_version,
      'Choose at most one supplied candidate that represents the same underlying customer problem and desired outcome. Existing Features, Known Bugs, Backlog Items, Roadmap Items, and Existing Work take precedence over creating a duplicate Opportunity when their actual scope already represents the problem. A prior decision may be selected only when it materially concerns the same problem. Product Areas and Product Strategy are supporting context and must not be selected as the primary match. Shared keywords or a broad product area are insufficient. Never broaden an existing record to absorb adjacent feedback. Use only supplied IDs and candidate types. Return NEEDS_REVIEW when a specific candidate is plausible but materially ambiguous. Return null candidateType/candidateId when no candidate is sufficiently plausible.',
      'production',
      'Add bounded Product Context and Product Memory matching',
      'system migration',
      now()
    ) RETURNING id INTO new_version;
    UPDATE die_prompt_versions SET status = 'archived' WHERE prompt_id = prompt_record AND id <> new_version AND status = 'production';
    UPDATE die_prompts SET production_version_id = new_version, updated_at = now() WHERE id = prompt_record;
  END IF;
END $$;

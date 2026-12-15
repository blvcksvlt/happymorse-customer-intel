CREATE TABLE "die_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"draft_version_id" uuid,
	"production_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"change_note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "die_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"encrypted_api_key" text NOT NULL,
	"encryption_iv" text NOT NULL,
	"encryption_tag" text NOT NULL,
	"key_last_four" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_test_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"display_name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"input_cost_per_million" real,
	"output_cost_per_million" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_task_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task" text NOT NULL,
	"primary_model_id" uuid,
	"fallback_model_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task" text NOT NULL,
	"status" text NOT NULL,
	"prompt_version_id" uuid,
	"prompt_version" integer,
	"model_id" uuid,
	"model_name" text NOT NULL,
	"provider_name" text NOT NULL,
	"organization_id" text,
	"entity_type" text,
	"entity_id" text,
	"structured_input" jsonb NOT NULL,
	"structured_output" jsonb,
	"confidence" real,
	"latency_ms" integer NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"total_tokens" integer,
	"estimated_cost" real,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "die_owner_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "die_prompt_versions" ADD CONSTRAINT "die_prompt_versions_prompt_id_die_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."die_prompts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_models" ADD CONSTRAINT "die_models_provider_id_die_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."die_providers"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_task_routes" ADD CONSTRAINT "die_task_routes_primary_model_id_die_models_id_fk" FOREIGN KEY ("primary_model_id") REFERENCES "public"."die_models"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_task_routes" ADD CONSTRAINT "die_task_routes_fallback_model_id_die_models_id_fk" FOREIGN KEY ("fallback_model_id") REFERENCES "public"."die_models"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD CONSTRAINT "die_runs_prompt_version_id_die_prompt_versions_id_fk" FOREIGN KEY ("prompt_version_id") REFERENCES "public"."die_prompt_versions"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "die_runs" ADD CONSTRAINT "die_runs_model_id_die_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."die_models"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "die_prompts_task_unique" ON "die_prompts" USING btree ("task");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_prompt_versions_prompt_version_unique" ON "die_prompt_versions" USING btree ("prompt_id","version");
--> statement-breakpoint
CREATE INDEX "die_prompt_versions_prompt_created_idx" ON "die_prompt_versions" USING btree ("prompt_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_providers_name_unique" ON "die_providers" USING btree ("name");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_models_provider_model_unique" ON "die_models" USING btree ("provider_id","model_id");
--> statement-breakpoint
CREATE INDEX "die_models_provider_idx" ON "die_models" USING btree ("provider_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_task_routes_task_unique" ON "die_task_routes" USING btree ("task");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_policies_key_unique" ON "die_policies" USING btree ("key");
--> statement-breakpoint
CREATE INDEX "die_runs_task_created_idx" ON "die_runs" USING btree ("task","created_at");
--> statement-breakpoint
CREATE INDEX "die_runs_status_created_idx" ON "die_runs" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX "die_runs_entity_idx" ON "die_runs" USING btree ("entity_type","entity_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "die_owner_sessions_token_hash_unique" ON "die_owner_sessions" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "die_owner_sessions_expires_idx" ON "die_owner_sessions" USING btree ("expires_at");

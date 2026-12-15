ALTER TABLE "product_context_items" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "product_context_items_org_source_external_unique" ON "product_context_items" USING btree ("organization_id","source","external_id");
--> statement-breakpoint
CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"external_workspace_id" text NOT NULL,
	"external_workspace_name" text NOT NULL,
	"encrypted_access_token" text,
	"access_token_iv" text,
	"access_token_tag" text,
	"encrypted_refresh_token" text,
	"refresh_token_iv" text,
	"refresh_token_tag" text,
	"token_expires_at" timestamp with time zone,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"connected_by_user_id" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_sync_status" text,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "integration_connections_org_provider_unique" ON "integration_connections" USING btree ("organization_id","provider");
--> statement-breakpoint
CREATE INDEX "integration_connections_provider_workspace_idx" ON "integration_connections" USING btree ("provider","external_workspace_id");
--> statement-breakpoint
CREATE TABLE "integration_oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"state_hash" text NOT NULL,
	"encrypted_code_verifier" text NOT NULL,
	"verifier_iv" text NOT NULL,
	"verifier_tag" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "integration_oauth_states_hash_unique" ON "integration_oauth_states" USING btree ("state_hash");
--> statement-breakpoint
CREATE INDEX "integration_oauth_states_org_provider_idx" ON "integration_oauth_states" USING btree ("organization_id","provider");
--> statement-breakpoint
CREATE TABLE "integration_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"delivery_id" text NOT NULL,
	"external_workspace_id" text,
	"event_type" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "integration_webhook_events_provider_delivery_unique" ON "integration_webhook_events" USING btree ("provider","delivery_id");
--> statement-breakpoint
CREATE TABLE "external_work_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"context_item_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"external_url" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "external_work_links" ADD CONSTRAINT "external_work_links_context_item_id_product_context_items_id_fk" FOREIGN KEY ("context_item_id") REFERENCES "public"."product_context_items"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "external_work_links_entity_provider_unique" ON "external_work_links" USING btree ("organization_id","provider","entity_type","entity_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "external_work_links_provider_external_unique" ON "external_work_links" USING btree ("organization_id","provider","external_id");
--> statement-breakpoint
CREATE TABLE "external_action_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"approved_by_user_id" text NOT NULL,
	"error" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "external_action_requests_entity_action_unique" ON "external_action_requests" USING btree ("organization_id","provider","action","entity_type","entity_id");

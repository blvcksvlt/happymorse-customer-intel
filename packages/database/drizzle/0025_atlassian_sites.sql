-- Jira sites that installed the Happy Morse Forge app. Each site gets its own workspace, keyed by the
-- organization ID "atlassian:<cloudId>". This is a directory table like app_organizations, read only
-- by the Forge API after the Forge invocation token is verified, so it is not tenant-scoped.
CREATE TABLE IF NOT EXISTS "atlassian_sites" (
  "cloud_id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "installation_id" text,
  "app_environment" text,
  "site_url" text,
  "demo_loaded_at" timestamp with time zone,
  "last_backlog_sync_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "atlassian_sites_organization_unique" ON "atlassian_sites" ("organization_id");

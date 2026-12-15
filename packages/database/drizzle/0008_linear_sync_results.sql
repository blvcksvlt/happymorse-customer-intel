CREATE TABLE "integration_sync_runs" (
  "id" text PRIMARY KEY NOT NULL,
  "connection_id" uuid NOT NULL REFERENCES "integration_connections"("id"),
  "organization_id" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "result" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Legacy jobs cannot publish a run-scoped result; release their old busy flag.
UPDATE integration_connections SET last_sync_status = NULL, last_sync_error = NULL
WHERE provider = 'linear' AND NOT (metadata ? 'syncRunId')
AND last_sync_status IN ('pending', 'syncing', 'indexing', 'completed_with_warnings');

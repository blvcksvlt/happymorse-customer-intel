CREATE TABLE IF NOT EXISTS "security_rate_limits" (
  "scope" text NOT NULL,
  "identifier_hash" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "count" integer DEFAULT 1 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "security_rate_limits_pk" PRIMARY KEY ("scope", "identifier_hash", "window_start")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_rate_limits_expiry_idx" ON "security_rate_limits" ("expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_audit_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_type" text NOT NULL,
  "actor_id" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text,
  "target_id" text,
  "outcome" text NOT NULL,
  "source_ip_hash" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_audit_events_action_idx" ON "security_audit_events" ("action");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_audit_events_created_idx" ON "security_audit_events" ("created_at");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_security_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'security audit events are immutable';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS security_audit_events_immutable ON "security_audit_events";
--> statement-breakpoint
CREATE TRIGGER security_audit_events_immutable BEFORE UPDATE OR DELETE ON "security_audit_events"
FOR EACH ROW EXECUTE FUNCTION prevent_security_audit_mutation();
--> statement-breakpoint
DO $$
DECLARE
  table_name text;
  tenant_tables text[] := ARRAY[
    'onboarding_profiles', 'opportunities', 'feedback', 'customer_accounts', 'source_documents',
    'product_areas', 'product_context_items', 'product_context_embeddings', 'opportunity_embeddings',
    'grouping_corrections', 'grouping_exclusions', 'decision_card_dismissals', 'clustering_runs',
    'feedback_pipeline_runs', 'die_match_reviews', 'feedback_embeddings', 'graph_projection_states',
    'feedback_analyses', 'opportunity_feedback', 'feedback_product_context', 'opportunity_product_context',
    'integration_connections', 'integration_sync_runs', 'integration_oauth_states', 'external_work_links',
    'external_publications', 'external_action_requests', 'product_decisions', 'artifacts', 'artifact_versions',
    'die_runs'
  ];
BEGIN
  FOREACH table_name IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (current_setting(''app.is_admin'', true) = ''true'' OR organization_id = nullif(current_setting(''app.organization_id'', true), '''')) WITH CHECK (current_setting(''app.is_admin'', true) = ''true'' OR organization_id = nullif(current_setting(''app.organization_id'', true), ''''))',
      table_name
    );
  END LOOP;
END $$;

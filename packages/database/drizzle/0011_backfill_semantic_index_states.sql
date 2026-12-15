INSERT INTO "graph_projection_states" ("organization_id", "entity_type", "entity_id", "status")
SELECT "organization_id", 'feedback', "id"::text, 'pending'
FROM "feedback"
WHERE "deleted_at" IS NULL
ON CONFLICT ("organization_id", "entity_type", "entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "graph_projection_states" ("organization_id", "entity_type", "entity_id", "status")
SELECT "organization_id", 'opportunity', "id"::text, 'pending'
FROM "opportunities"
ON CONFLICT ("organization_id", "entity_type", "entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "graph_projection_states" ("organization_id", "entity_type", "entity_id", "status")
SELECT "organization_id", 'product_area', "id"::text, 'pending'
FROM "product_areas"
ON CONFLICT ("organization_id", "entity_type", "entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "graph_projection_states" ("organization_id", "entity_type", "entity_id", "status")
SELECT "organization_id", 'product_context', "id"::text, 'pending'
FROM "product_context_items"
ON CONFLICT ("organization_id", "entity_type", "entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "graph_projection_states" ("organization_id", "entity_type", "entity_id", "status")
SELECT "organization_id", 'decision', "id"::text, 'pending'
FROM "product_decisions"
ON CONFLICT ("organization_id", "entity_type", "entity_id") DO NOTHING;

INSERT INTO "die_task_routes" ("task", "primary_model_id", "fallback_model_id", "created_at", "updated_at")
SELECT 'feedback.analysis', "primary_model_id", "fallback_model_id", now(), now()
FROM "die_task_routes"
WHERE "task" IN ('feedback.relevance', 'feedback.problem_extraction', 'feedback.outcome_extraction', 'feedback.severity', 'feedback.urgency')
  AND "primary_model_id" IS NOT NULL
ORDER BY CASE "task" WHEN 'feedback.relevance' THEN 0 ELSE 1 END
LIMIT 1
ON CONFLICT ("task") DO NOTHING;
--> statement-breakpoint
INSERT INTO "die_task_routes" ("task", "primary_model_id", "fallback_model_id", "created_at", "updated_at")
SELECT 'feedback.matching', "primary_model_id", "fallback_model_id", now(), now()
FROM "die_task_routes"
WHERE "task" IN ('opportunity.match', 'feedback.related_match')
  AND "primary_model_id" IS NOT NULL
ORDER BY CASE "task" WHEN 'opportunity.match' THEN 0 ELSE 1 END
LIMIT 1
ON CONFLICT ("task") DO NOTHING;

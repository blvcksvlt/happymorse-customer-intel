CREATE TABLE IF NOT EXISTS "decision_card_dismissals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "card_id" text NOT NULL,
  "fingerprint" text NOT NULL,
  "dismissed_by_user_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "decision_card_dismissals_card_unique" ON "decision_card_dismissals" ("organization_id", "card_id");
--> statement-breakpoint
INSERT INTO "die_policies" ("key", "name", "description", "value") VALUES
  ('suggestions.duplicate_similarity', 'Duplicate suggestion similarity', 'Minimum similarity between two problems before Happy Morse asks the PM whether to combine them. Nothing is combined without the PM.', '0.8'::jsonb),
  ('suggestions.outlier_similarity', 'Misplaced report similarity', 'A report whose similarity to the rest of its problem falls below this value is suggested for separation. Nothing moves without the PM.', '0.6'::jsonb)
ON CONFLICT ("key") DO NOTHING;

ALTER TABLE "invite_codes" ADD COLUMN IF NOT EXISTS "max_uses" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invite_codes_max_uses_check'
  ) THEN
    ALTER TABLE "invite_codes"
      ADD CONSTRAINT "invite_codes_max_uses_check" CHECK ("max_uses" >= 1);
  END IF;
END $$;

ALTER TABLE "die_models" ADD COLUMN "capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "die_models" m SET "capabilities" = '["embedding"]'::jsonb
FROM "die_providers" p WHERE m.provider_id = p.id AND
((p.provider = 'openai' AND m.model_id ~ '^text-embedding-') OR
 (p.provider = 'google' AND m.model_id ~ '^(text-embedding-|gemini-embedding-|embedding-001$)') OR
 (p.provider = 'mistral' AND m.model_id IN ('mistral-embed', 'codestral-embed')) OR
 (p.provider = 'cohere' AND m.model_id ~ '^embed-'));
--> statement-breakpoint
UPDATE "die_models" m SET "capabilities" = '["language"]'::jsonb
FROM "die_providers" p WHERE m.provider_id = p.id AND m.capabilities = '[]'::jsonb AND
((p.provider = 'openai' AND m.model_id ~ '^(gpt-|o[134](-|$)|chatgpt-)' AND m.model_id !~ 'image|audio|transcrib|tts|realtime') OR
 (p.provider = 'anthropic' AND m.model_id ~ '^claude-') OR
 (p.provider = 'google' AND m.model_id ~ '^gemini-' AND m.model_id !~ 'embedding|image|audio|tts|robotics') OR
 (p.provider = 'xai' AND m.model_id ~ '^grok-' AND m.model_id !~ 'image|video') OR
 (p.provider = 'deepseek' AND m.model_id IN ('deepseek-chat', 'deepseek-reasoner')) OR
 (p.provider = 'cohere' AND m.model_id ~ '^command'));
--> statement-breakpoint
UPDATE integration_connections SET status = 'connected' WHERE provider = 'linear' AND status IN ('syncing', 'error') AND encrypted_access_token IS NOT NULL;

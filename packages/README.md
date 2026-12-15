# Shared packages

- `config` — Zod-validated environment values and shared TypeScript configuration.
- `database` — PostgreSQL, Drizzle schemas, and migrations. PostgreSQL is canonical.
- `ai` — the single model interface, using dynamic `provider:model` identifiers through Vercel AI SDK.
- `product-intelligence` — shared ingestion, semantic analysis, opportunity grouping, decisions, reconsideration, and artifact lifecycle.
- `authentication` — Clerk Organization context and authorization helpers.
- `workflows` — Inngest registration.
- `integrations` — OAuth, synchronization, webhooks, and outbound publication adapters.
- `die` — the intelligence control plane, prompts, routing, model configuration, and owner authentication.
- `design-system` — the single non-marketing home for Carbon styles, tokens, CSS Modules, and shared components.

Product code should import these package APIs and should not create independent vendor clients or visual foundations inside an application.

# Shared packages

- `config` — validated environment values and shared TypeScript configuration.
- `database` — PostgreSQL, Drizzle schemas and migrations. PostgreSQL is canonical.
- `ai` — the single model interface, using `provider:model` identifiers through Vercel AI SDK.
- `product-intelligence` — ingestion, analysis, grouping, impact and evidence health, decisions, reconsideration, documents and Jira work plans.
- `workflows` — Inngest functions.
- `integrations` — Jira backlog sync, feedback intake and links to problems.
- `die` — the intelligence control plane: prompts, routing, model configuration and owner authentication.
- `design-system` — styles and components for DIE Console.

Product code imports these package APIs and does not create its own vendor clients.

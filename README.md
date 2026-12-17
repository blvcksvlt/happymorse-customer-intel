# Happy Morse

> **Challenge before you decide.** Before a product manager commits the team to a customer problem, Happy Morse shows where the evidence is weak (plain rules, no AI) and the strongest case against committing (one call to Gemma 4, an open-weight model, on the Gemini API free tier). Commit unlocks only after the PM confirms they weighed it. Full write-up: [docs/challenge-before-you-decide.md](docs/challenge-before-you-decide.md). Free deployment and the shared demo login: [docs/deploy-free.md](docs/deploy-free.md).
>
> This feature is built on the existing Happy Morse codebase, which is included here as a pre-existing component.

Happy Morse is a Bun-managed TypeScript monorepo powered by Turborepo. The existing Next.js application remains in `apps/web`; infrastructure concerns live behind shared packages so product code does not depend directly on vendors.

## Workspace

- `apps/web` — Next.js and React application with Clerk.
- `apps/die-console` — separate owner-only Next.js administration application for DIE, served on port 3001 in development.
- `packages/config` — validated environment schemas and shared TypeScript configuration.
- `packages/database` — PostgreSQL pool, Drizzle client, schema entry point, and migration configuration.
- `packages/ai` — Vercel AI SDK registry and model resolver.
- `packages/die` — headless intelligence runtime, prompt registry, model routing, policies, encrypted providers, execution telemetry, and owner sessions.
- `packages/product-intelligence` — the organization-scoped feedback, clustering, impact ranking, corrections, decision-memory, and artifact workflow, plus pgvector similarity search.
- `packages/integrations` — Linear and Jira (existing work in, approved tickets out), Intercom, Slack, and Notion (feedback in; Slack digest and Notion document publishing out). Shared OAuth plumbing lives in `oauth.ts`; everything sent out is recorded in `external_publications`.
- `packages/authentication` — Clerk Organization guards, permission helpers, and workspace switcher.
- `packages/workflows` — Inngest client and the durable feedback-intelligence pipeline registry.
- `packages/design-system` — the single non-marketing design source: Carbon styles, Tailwind utilities, design tokens, CSS Modules, and reusable UI components. Landing-page visuals remain isolated in `packages/landing-page`.
- `packages/challenge` — **Challenge before you decide**: evidence-health checks and an AI counter-case shown before a PM commits to a customer problem.
- `demo-data` — synthetic customer feedback CSVs for trying the app.

## Local setup

1. Install Bun 1.4 or newer.
2. Copy `.env.example` to `.env` and supply credentials.
3. Enable Organizations in the Clerk dashboard. Happy Morse treats an active Clerk Organization as the current workspace; personal workspaces are hidden by the shared switcher.
4. Add a Clerk webhook for `/api/webhooks/clerk`, subscribe it to user, session, organization, and organization-membership events, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET`. The endpoint must be publicly reachable; use a tunnel for local webhook testing. DIE Console also refreshes its directory directly from Clerk when opened, so missed or delayed webhook deliveries are repaired automatically.
5. Install dependencies with `bun install`.
6. Apply the database migration with `bun run db:migrate`.
7. Start the application with `bun run dev`. The command starts both the Turborepo applications and the local Inngest worker.

### Required configuration checklist

Placeholders for everything below are in `.env.example`.

- **PostgreSQL with pgvector** — `DATABASE_URL`. Similarity search uses the `vector` extension (enabled by migration 0014; available on Neon and most managed PostgreSQL). No separate search service is needed.
- **DIE Console models** (`http://localhost:3001` → Models) — add provider keys and assign a model to every task: `feedback.analysis`, `feedback.extraction` (splits long conversations; falls back to the `feedback.analysis` model when unassigned), `retrieval.embedding` (OpenAI, Google, Mistral, or Cohere embedding model), `feedback.matching`, `feedback_match.verify`, `opportunity_match.verify`, `work_item_match.verify`, `opportunity.synthesis`, `opportunity.recommendation`, `decision.reconsideration`, the six `artifact.*` tasks, and `delivery.ticket_plan` (breaks approved work into tickets; falls back to the `artifact.prd` model, and to the document's own sections when no model is available). Use a different model for the verifier tasks than for `feedback.matching` so the second check is independent.
- **Linear** — `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, and a `LINEAR_REDIRECT_URI` that exactly matches the Linear OAuth app. Webhooks additionally need `LINEAR_WEBHOOK_SECRET` and a publicly reachable URL (for example through ngrok) subscribed to Issue events. Sharing evidence onto Linear issues needs the `comments:create` scope, so reconnect Linear once after upgrading.
- **Intercom** — `INTERCOM_CLIENT_ID`, `INTERCOM_CLIENT_SECRET`, and `INTERCOM_REDIRECT_URI` from an Intercom Developer Hub app with read access to conversations, contacts, and companies. Optional webhooks: point `conversation.admin.closed` at `/api/integrations/intercom/webhook`; otherwise an hourly sync runs.
- **Slack** — `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`, `SLACK_REDIRECT_URI`. In the Slack app: OAuth redirect URL = `SLACK_REDIRECT_URI`; bot scopes `channels:read`, `channels:history`, `channels:join`, `groups:read`, `groups:history`, `chat:write`, `users:read`; Event Subscriptions request URL `/api/integrations/slack/events` with bot events `message.channels`, `message.groups`, `app_uninstalled`, `tokens_revoked`. Without events an hourly import still runs. Enable public distribution so other workspaces can install it.
- **Jira Cloud** — `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`, `JIRA_REDIRECT_URI` from an OAuth 2.0 (3LO) app in the Atlassian developer console with Jira API scopes `read:jira-work`, `write:jira-work`, `manage:jira-webhook` (no user-profile scopes; Happy Morse stores no Atlassian account data) and the callback URL set to `JIRA_REDIRECT_URI`. When `NEXT_PUBLIC_APP_URL` is a public HTTPS address, Happy Morse registers a Jira webhook per site (issue created/updated/deleted, filtered to the synced projects) at `/api/integrations/jira/webhook`, renews it before Jira's 30-day expiry, and reconciles daily; otherwise it syncs hourly.
- **Notion** — `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, `NOTION_REDIRECT_URI` from a public Notion integration with read, insert, and update content capabilities and the redirect URI set to `NOTION_REDIRECT_URI`. Users choose which pages Happy Morse can see on Notion's consent screen.
- **Inngest (production)** — `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, and `INNGEST_DEV=0`.

## DIE and DIE Console

DIE is the only interface used by product workflows for focused feedback understanding, bounded retrieval and matching, independent verification, synthesis, decision reconsideration, artifact generation, and artifact revision. Inngest orchestrates the explicit pipeline; it is not an autonomous agent. Each AI stage loads its production prompt, assigned database-backed AI configuration, and policies from PostgreSQL, then stores a structured run linked to the overall feedback workflow. Provider credentials saved from the Models page are encrypted with `PROVIDER_CREDENTIALS_ENCRYPTION_KEY` and are never returned by its API. Provider keys, selected models, and DIE task assignments are managed in DIE Console rather than environment variables or a separate routing screen.

DIE Console uses a separate owner credential and opaque PostgreSQL-backed session; it does not use Clerk and is not linked from the Happy Morse customer application. Configure `DIE_OWNER_USERNAME`, `DIE_OWNER_PASSWORD_HASH`, `DIE_OWNER_TOTP_SECRET`, `DIE_PUBLIC_APP_URL`, and `DIE_OWNER_SESSION_DAYS` in the root `.env`. Generate the password hash and authenticator secret without storing plaintext credentials:

```bash
bun run die:hash-password
bun run die:generate-totp-secret
```

The command asks for the password without echoing it or storing it. Copy only the printed `scrypt:...` value into `DIE_OWNER_PASSWORD_HASH`, then start the monorepo. Happy Morse runs at `http://localhost:3000`; DIE Console runs separately at `http://localhost:3001`.

The repository uses `bun.lock` as its only package-manager lockfile.

## Data and service boundaries

PostgreSQL is the canonical source of truth and also runs similarity search through pgvector. Embeddings are stored as jsonb (canonical) and as `vector` columns with per-dimension HNSW indexes, so a record is searchable as soon as its embedding is saved and every search is scoped to the workspace in the same query. Opportunities are represented by the normalized centroid of their evidence embeddings. Drizzle schema and migrations belong in `packages/database`.

Application code should select AI models through `@happymorse/ai`. Adding or changing a provider is isolated to that package and DIE Console configuration.

## Product workflow

The product does the housekeeping; the PM only makes decisions. The app has six sections: **Decision Inbox**, **Customer Problems** (internally "Opportunities"), **Customer Feedback**, **Product Backlog** (internally "Product Context"), **Decision History** (Product Memory), and **Integrations**.

1. **Intake.** Manual entry, CSV import, pasted conversations, and Intercom all enter the same ingestion service. Long conversations are split into one report per problem. Customer accounts are structured (ARR, segment, plan).
2. **Understanding and attach-on-arrival.** Each report is saved first, analyzed, embedded, and compared with similar records. Reports that clearly belong to an existing problem or existing work are attached after an independent verifier PASS.
3. **Organizing.** A debounced job (about 90 seconds after processing, and hourly) groups unassigned reports, attaches them to existing problems or work, and creates problems only from verified, coherent groups. Failed processing is retried automatically with backoff (`processing-retry-sweep`, every 15 minutes); the UI shows only "Up to date" / "Organizing" and one banner when something needs setup.
4. **Decision Inbox.** `buildDecisionCards` (`packages/product-intelligence/src/decision-cards.ts`) produces one ranked list: problems that need a decision, growing problems, decisions to revisit, critical one-off reports, demand on planned or shipped work, and suggested fixes (possible duplicates, misplaced reports, uncertain matches). Each card has one recommended action; dismissed cards return only when their evidence fingerprint changes (`decision_card_dismissals`). Duplicate and misplaced-report suggestions use the `suggestions.duplicate_similarity` and `suggestions.outlier_similarity` policies.
5. **Problem brief.** Each problem reads as a one-page brief: headline, why now, the strongest customer quotes, linked work, and an automatic recommendation that sees the impact score and ARR. Accept records the decision, drafts a cited problem brief, and offers a Linear issue for approval; Not now suggests a revisit rule; Reject asks for a reason. Manual corrections (move, separate, combine) sit behind "Something's wrong?".
6. **Decision History.** Decisions are append-only with an evidence snapshot and optional revisit condition (evaluated on new evidence and hourly for dates).
7. **Documents.** Documents belong to their problem and cite evidence inline ([E1] customer evidence, [W1] linked work, [D1] decisions); uncited claims are flagged under Open Questions. They export to PDF with an evidence appendix.
8. **Sending approved work.** An accepted problem or approved document shows **Send to Linear / Jira / Notion**. Happy Morse plans a parent ticket (Linear parent issue or Jira epic) with child tickets from the problem and its documents (`delivery.ticket_plan`), adds customer evidence and a link back, sets priority from impact, and shows the plan for review. Nothing is created until the PM confirms; each created item is recorded in `external_publications`, so sending again only creates what is missing. The parent ticket becomes existing work linked to the problem. Notion receives the approved document as a page (sending again replaces it). Evidence summaries can also be posted onto linked Linear issues.
9. **Delivery status.** Linear and Jira syncs and webhooks keep the status of every ticket Happy Morse created. Each problem shows its delivery progress (not started, in progress, done, cancelled, with child tickets done); if the team cancels or deletes the work for an accepted problem, a "Work cancelled" decision card asks the PM to revisit.
10. **Slack.** Chosen feedback channels are imported (top-level messages with their threads) and split into feedback, attributing the customer or company when the message names them. A weekly digest of decision cards is posted to the chosen channel every Monday 09:00 UTC, or on demand.

## Common commands

- `bun run dev` — start development tasks through Turborepo.
- `bun run dev:inngest` — start the local Inngest orchestrator for feedback processing.
- `bun run build` — build workspace applications and packages.
- `bun run db:generate` — generate Drizzle migrations after schema changes.
- `bun run db:migrate` — apply Drizzle migrations.
- `bun run db:studio` — open Drizzle Studio.

## Shared UI

All non-marketing visual rules live in `packages/design-system`. Change tokens, shared styles, page-specific CSS, or reusable components there. The only intentional exception is `packages/landing-page`, whose marketing visuals are isolated from the authenticated product and DIE Console.

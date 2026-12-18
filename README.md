# Happy Morse for Jira

Happy Morse turns customer feedback in Jira into decisions. Feedback arrives from Jira Service Management requests, "Customer feedback" issues, or a CSV file. Happy Morse groups it into customer problems, ranks them by the customers and revenue behind them, matches them to your Jira work, helps the team decide, drafts PRDs and other documents with every claim cited, and turns a decision into Jira work.

The product is the Atlassian Forge app in [`forge/`](forge/README.md). Everything else in this repository is the service behind it.

## Repository

- `forge` — **Happy Morse for Jira**: the app page (Home, Decision Inbox, Customer Feedback, Customer Problems, Product Backlog, Artifacts, Decision History, Settings), the Customer evidence issue panel, and a Rovo agent with MCP tools. It builds with the Forge CLI and is not a Bun workspace. See [forge/README.md](forge/README.md).
- `apps/web` — the service the Forge app calls: `/api/forge` (verified with the Forge invocation token; each Jira site gets its own workspace), `/api/forge/download` (signed PDF and Word downloads) and `/api/inngest` (the background pipeline).
- `apps/die-console` — the owner-only console for DIE: AI providers, models, prompts, policies and runs.
- `packages/product-intelligence` — feedback analysis, grouping into problems, impact ranking, evidence health, decision cards, decisions, documents and Jira work plans.
- `packages/integrations` — Jira: backlog sync, feedback intake and links between problems and issues.
- `packages/workflows` — Inngest functions for the pipeline.
- `packages/die` — the intelligence engine: prompts, model routing, policies and run records.
- `packages/ai` — the model interface (Vercel AI SDK).
- `packages/database` — PostgreSQL with pgvector, Drizzle schema and migrations.
- `packages/config` — validated environment values and shared TypeScript configuration.
- `packages/design-system` — styles and components for DIE Console.
- `demo-data` — synthetic customer feedback and backlog for the sample data.

## Local setup

1. Install Bun 1.4 or newer.
2. Copy `.env.example` to `.env` and fill it in.
3. `bun install`, then `bun run db:migrate`.
4. `bun run dev` starts the service on `http://localhost:3000`, DIE Console on `http://localhost:3001`, and the local Inngest worker.
5. In DIE Console, add model keys and assign a model to every task (see [docs/deploy.md](docs/deploy.md)).

To use the Jira app against your local service, change `remotes[0].baseUrl` in `forge/manifest.yml` to a public tunnel URL and run `forge deploy`.

## DIE Console

DIE Console uses its own owner credential and a PostgreSQL-backed session. Set `DIE_OWNER_USERNAME`, `DIE_OWNER_PASSWORD_HASH`, `DIE_OWNER_TOTP_SECRET`, `DIE_PUBLIC_APP_URL` and `DIE_OWNER_SESSION_DAYS` in `.env`. Generate the hash and the authenticator secret without storing plaintext:

```bash
bun run die:hash-password
bun run die:generate-totp-secret
```

Provider keys saved in the console are encrypted with `PROVIDER_CREDENTIALS_ENCRYPTION_KEY` and never returned by its API.

## How feedback becomes a decision

1. **Intake.** Jira Service Management requests, "Customer feedback" issues and CSV rows all go through one ingestion service. Long conversations are split into one report per problem.
2. **Understanding.** Each report is saved, analyzed, embedded, and compared with similar records. Reports that clearly belong to an existing problem or Jira issue are attached after an independent verifier agrees.
3. **Organizing.** A debounced job groups unassigned reports into problems from verified, coherent groups. Failed processing is retried automatically.
4. **Decision Inbox.** `buildDecisionCards` (`packages/product-intelligence/src/decision-cards.ts`) produces one ranked list of questions: problems needing a decision, growing problems, decisions to revisit, critical one-off reports, demand on planned or shipped Jira work, and suggested fixes.
5. **Decisions.** Commit, Not now (with a revisit rule) or Decline. Decisions are append-only, with an evidence snapshot.
6. **Documents.** PRDs, problem briefs, user stories and acceptance criteria cite their evidence inline and download as PDF or Word.
7. **Jira work.** A committed problem or a document becomes a parent issue with child issues, reviewed before anything is created. Its Jira status shows on the problem, and if the work is cancelled the inbox asks whether the decision still stands.

## Common commands

- `bun run dev` — start the service, DIE Console and the local Inngest worker.
- `bun test` — run the tests.
- `bun run db:generate` / `bun run db:migrate` — create and apply Drizzle migrations.
- `bun scripts/sync-forge-shared.ts` — copy the shared scoring and contracts into `forge/src/shared` (`--check` in CI).

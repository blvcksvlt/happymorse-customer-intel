# Deploy the Happy Morse service

Happy Morse for Jira (the Forge app in `forge/`) calls one service: `apps/web`, which runs the API at `/api/forge`, signed document downloads at `/api/forge/download`, and the background pipeline at `/api/inngest`. Use new keys for every service, never production ones.

| Piece | Service | What you need |
| --- | --- | --- |
| Database with pgvector | Railway PostgreSQL | `DATABASE_URL` (the database's public connection string) |
| Service (`apps/web`) | Vercel, root directory `apps/web` | the environment variables below |
| Background pipeline | Inngest Cloud | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV=0` |
| Language and embedding models | Any provider DIE Console supports. Happy Morse uses OpenAI. | one API key |

## 1. Database

1. Create a PostgreSQL database on Railway and copy its public connection string into `.env` as `DATABASE_URL`.
2. Run `bun install`, then `bun run db:migrate`.

## 2. Models (once, from your computer)

Model keys live in the database, encrypted with `PROVIDER_CREDENTIALS_ENCRYPTION_KEY`, and are set in DIE Console. Run it locally against the same database, with the same encryption key as the deployment.

1. Run `bun --env-file="$PWD/.env" run --cwd apps/die-console dev` and open `http://localhost:3001`. Under `next dev` on localhost the console needs no login.
2. Under **Models**, add a language model for every language task and an embedding model for `retrieval.embedding`. Use a different model for the three `*.verify` tasks than for `feedback.matching`, so the second check is independent.
3. Click **Test** on each configuration.

## 3. Service

Set these on Vercel (and in `.env` locally): `DATABASE_URL`, `NEXT_PUBLIC_APP_URL` (your Vercel URL), the Inngest keys, `PROVIDER_CREDENTIALS_ENCRYPTION_KEY` and `FORGE_APP_ID` (the `app.id` in `forge/manifest.yml`). In Inngest, sync the app at `https://<your app>/api/inngest`.

## 4. Sample data for the Jira app

**Settings → Sample data** in the Jira app copies a template workspace that is already analyzed, so a new site sees ranked problems within a minute.

1. `bun run demo:setup` prints `DEMO_USER_ID` and `DEMO_ORGANIZATION_ID`. Add both to `.env` and Vercel, and set `FORGE_DEMO_TEMPLATE_ORGANIZATION_ID` to the same organization ID.
2. `bun run demo:reset` loads the sample backlog (`demo-data/field-service-backlog.csv`) and customer feedback (`demo-data/field-service-feedback.csv`) into the template and queues them for analysis. Give the pipeline a few minutes to group the reports into customer problems.

## 5. The Jira app

See [forge/README.md](../forge/README.md) to deploy and install the Forge app.

## DIE Console

DIE Console (`apps/die-console`) is the admin app for the Decision Intelligence Engine, the part of the service that runs every AI task. It is not part of the Jira app and is only used by whoever runs the service.

| Page | What it does |
| --- | --- |
| Overview | Which model runs each task, recent runs, success count and average latency. |
| Prompts | The instructions for each AI task, with versions. Published versions can't be edited, only replaced. |
| Models | Add a provider key, pick a model and assign it to tasks. Keys are checked, then stored encrypted. |
| Playground | Run a task with any prompt version and model on your own input, and see the output, tokens and cost. |
| Runs | Every AI call, with its model, tokens, cost and the step of the feedback pipeline it belongs to. |
| Policies | Thresholds and switches that limit what Happy Morse may do, such as matching confidence. |

Changes take effect on the next run, with no redeploy.


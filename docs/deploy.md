# Deploy the Happy Morse service

Happy Morse for Jira (the Forge app in `forge/`) calls one service: `apps/web`, which runs the API at `/api/forge`, signed document downloads at `/api/forge/download`, and the background pipeline at `/api/inngest`. This is how to run it on free tiers. Use new keys for every service, never production ones.

| Piece | Service (free plan) | What you need |
| --- | --- | --- |
| Database with pgvector | Neon | `DATABASE_URL` (pooled connection string, `sslmode=require`) |
| Service (`apps/web`) | Vercel Hobby, root directory `apps/web` | the environment variables below |
| Background pipeline | Inngest Cloud | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV=0` |
| Language and embedding models | Any provider DIE Console supports, for example Google AI Studio | one API key |

## 1. Database

1. Create a Neon project and copy its pooled connection string into `.env` as `DATABASE_URL`.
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

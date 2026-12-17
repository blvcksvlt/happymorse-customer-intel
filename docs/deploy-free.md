# Deploy on free tiers

This is how to run Happy Morse with **Challenge before you decide** for judges at no cost, with synthetic data only. Use new keys for every service, never production ones.

| Piece | Service (free plan) | What you need |
| --- | --- | --- |
| Database with pgvector | Neon, a new project | `DATABASE_URL` (pooled connection string, `sslmode=require`) |
| Web app (`apps/web`) | Vercel Hobby, root directory `apps/web` | the environment variables below |
| Background pipeline | Inngest Cloud, free plan | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV=0` |
| Sign-in | Clerk, a new application with Organizations enabled | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET` |
| Language models | Google AI Studio (Gemini API), free tier: open-weight `gemma-4-31b-it` and `gemma-4-26b-a4b-it` | one AI Studio API key (aistudio.google.com, no card) |
| Embeddings | Same key, free tier: `gemini-embedding-2` | the same key |

## 1. Database

1. Create a Neon project and copy its pooled connection string into `.env` as `DATABASE_URL`.
2. Run `bun install`, then `bun run db:migrate`. Migration 0014 enables pgvector and 0024 adds the challenge table.

## 2. Models (once, from your computer)

The model keys live in the database, encrypted with `PROVIDER_CREDENTIALS_ENCRYPTION_KEY`, and are set in DIE Console. You don't need to deploy the console. Run it locally against the Neon database, using the same encryption key as the deployment.

1. Run `bun --env-file="$PWD/.env" run --cwd apps/die-console dev` and open `http://localhost:3001`. Under `next dev` on localhost the console needs no login.
2. Under **Models**, add three Google configurations with your AI Studio key:
   - `gemma-4-31b-it` (Language): every language task except the three verification tasks, including `decision.challenge`.
   - `gemma-4-26b-a4b-it` (Language): `feedback_match.verify`, `opportunity_match.verify`, `work_item_match.verify`, so the second check uses a different model.
   - `gemini-embedding-2` (Embedding): `retrieval.embedding`.
3. Click **Test** on each configuration.

Free tiers have per-minute and per-day limits. If a call is rate-limited, the challenge panel still shows the rule checks and says the AI part is unavailable.

## 3. Web app

Set these on Vercel (and in `.env` locally): `DATABASE_URL`, `NEXT_PUBLIC_APP_URL` (your Vercel URL), the Clerk keys and URLs from `.env.example`, the Inngest keys, and `PROVIDER_CREDENTIALS_ENCRYPTION_KEY`. In Clerk, add the webhook at `/api/webhooks/clerk` as described in the README. In Inngest, sync the app at `https://<your app>/api/inngest`.

## 4. "Try the demo"

1. `bun run demo:setup` creates a Clerk demo user and workspace and prints `DEMO_USER_ID` and `DEMO_ORGANIZATION_ID`.
2. Add both to Vercel and redeploy. **Try the demo** is the landing page's only way in: it signs visitors into that workspace with a one-time token (`apps/web/app/demo/route.ts`), with no sign-up and no invite code.
3. `bun run demo:reset` loads the demo product backlog (`demo-data/field-service-backlog.csv`, standing in for Linear or Jira) and the customer feedback (`demo-data/field-service-feedback.csv`), and queues both for analysis. Give the pipeline a few minutes to group the reports into customer problems.
4. Inside the demo workspace, the sidebar shows **Clear workspace**. A judge can empty the workspace and start fresh with their own data. Nothing is reloaded and no AI runs, and connected integrations stay connected. To load the demo data again, run `bun run demo:reset` yourself.

Everyone who clicks **Try the demo** shares one workspace as an admin. Connect only throwaway Linear, Jira, Slack, Intercom or Notion workspaces made for the demo, never real ones. Integrations you connect stay connected when the workspace is cleared or reset.

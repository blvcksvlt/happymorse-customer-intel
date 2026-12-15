# Deploy on free tiers

This is how to run Happy Morse with **Challenge before you decide** for judges at no cost, with synthetic data only. Use new keys for every service, never production ones.

| Piece | Service (free plan) | What you need |
| --- | --- | --- |
| Database with pgvector | Neon, a new project | `DATABASE_URL` (pooled connection string, `sslmode=require`) |
| Web app (`apps/web`) | Vercel Hobby, root directory `apps/web` | the environment variables below |
| Background pipeline | Inngest Cloud, free plan | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV=0` |
| Sign-in | Clerk, a new application with Organizations enabled | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET` |
| Language model | Groq, free tier: `llama-3.3-70b-versatile` | a Groq API key |
| Embeddings | Google AI Studio, free tier: a Gemini embedding model | a Gemini API key |

## 1. Database

1. Create a Neon project and copy its pooled connection string into `.env` as `DATABASE_URL`.
2. Run `bun install`, then `bun run db:migrate`. Migration 0014 enables pgvector and 0024 adds the challenge table.

## 2. Models (once, from your computer)

The model keys live in the database, encrypted with `PROVIDER_CREDENTIALS_ENCRYPTION_KEY`, and are set in DIE Console. You don't need to deploy the console. Run it locally against the Neon database, using the same encryption key as the deployment.

1. Fill the `DIE_OWNER_*` values in `.env` (`bun run die:hash-password`, `bun run die:generate-totp-secret`), then `bun run dev` and open `http://localhost:3001`.
2. Under **Models**, add Groq with your key and the model `llama-3.3-70b-versatile`, and Google with your key and a Gemini embedding model.
3. Assign Llama 3.3 70B to every language task, including `decision.challenge`, and the Gemini model to `retrieval.embedding`. For the three `*.verify` tasks, pick a different model if you can (another open model on Groq), so the second check is independent.

Free tiers have per-minute and per-day limits. If a call is rate-limited, the challenge panel still shows the rule checks and says the AI part is unavailable.

## 3. Web app

Set these on Vercel (and in `.env` locally): `DATABASE_URL`, `NEXT_PUBLIC_APP_URL` (your Vercel URL), the Clerk keys and URLs from `.env.example`, the Inngest keys, `PROVIDER_CREDENTIALS_ENCRYPTION_KEY`, and leave `HAPPYMORSE_API_URL` unset. In Clerk, add the webhook at `/api/webhooks/clerk` as described in the README. In Inngest, sync the app at `https://<your app>/api/inngest`.

## 4. "Try the demo"

1. `bun run demo:setup` creates a Clerk demo user and workspace and prints `DEMO_USER_ID` and `DEMO_ORGANIZATION_ID`.
2. Add both to Vercel, plus `NEXT_PUBLIC_DEMO_ENABLED=true`, and redeploy. The landing page now shows **Try the demo**, which signs visitors into that workspace with a one-time token (`apps/web/app/demo/route.ts`).
3. `bun run demo:reset` loads the demo product backlog (`demo-data/field-service-backlog.csv`, standing in for Linear or Jira) and the customer feedback (`demo-data/field-service-feedback.csv`), and queues both for analysis. Give the pipeline a few minutes to group the reports into customer problems.
4. For a nightly reset, add the repository secrets `DATABASE_URL`, `CLERK_SECRET_KEY` and `INNGEST_EVENT_KEY`, the variables `DEMO_USER_ID` and `DEMO_ORGANIZATION_ID`, and `DEMO_RESET_ENABLED=true`. The workflow `.github/workflows/demo-reset.yml` then runs at 02:00 UTC.

Everyone who clicks **Try the demo** shares one workspace as an admin. Connect only throwaway Linear, Jira, Slack, Intercom or Notion workspaces made for the demo, never real ones. Integrations you connect stay connected across nightly resets.

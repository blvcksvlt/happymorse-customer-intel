# Happy Morse for Jira (Forge app)

Happy Morse for Jira turns customer feedback into decisions inside Jira. Feedback arrives from Jira Service Management tickets, from a "Customer feedback" issue type or form in any Jira project, or from a CSV file. Happy Morse groups it into customer problems, ranks them by revenue and severity, argues the other side before the team commits, and sends the decision to Jira as an epic with child work items. Every screen is built with Atlassian UI Kit components.

## Where it lives in Jira

- **Apps → Happy Morse** (a full app page with its own navigation):
  - **Home**: feedback volume, problem trends, impact, coverage and decision charts for a chosen date range.
  - **Decision Inbox**: the next decisions to make, each with a preview and confirmation before anything changes.
  - **Customer Feedback**: every report and conversation with its analysis and where it was placed. Move, retry or delete a report, or add one by hand.
  - **Customer Problems**: evidence, customer voices (move, split, remove), **Challenge before deciding**, accept/defer/reject, merge, documents (generate, edit, revise with AI, version, approve) and **Send to Jira**, which creates an epic with child work items.
  - **Product Backlog**: Jira issues ranked by customer evidence. **Share evidence on the issue** posts a Customer evidence comment.
  - **Decision History**: every decision, who made it and why.
- **Issue panel ("Customer evidence")** and **project page ("Customer-ranked backlog")**, as before.
- **Rovo agent "Happy Morse"** and **rovo:mcp** tools.
- **Admin page** (Jira settings → Apps → Happy Morse): projects to read, **Customer feedback sources**, file import, and sample data.

## How customer feedback gets in

1. **Jira Service Management**: choose service projects under Customer feedback sources. Every request becomes a report. The customer is taken from the JSM organization, then the email domain, then the reporter.
2. **Customer feedback issue type or form**: any issue whose type is "Customer feedback", or that carries the label `customer-feedback`, is imported. A Jira form can create these issues. Lines like `Company: Acme`, `ARR: 120000` or `Segment: Enterprise` in the description fill in the customer.
3. **CSV file**: "Import customer feedback from a file" on the admin page.

Saving the sources imports the last 365 days. After that, issue events bring new feedback in as it arrives. Feedback issues are never treated as backlog work.

## How it works

```mermaid
flowchart LR
  subgraph Atlassian["Atlassian (Forge)"]
    UI[App page, issue panel,<br/>project page, admin page<br/>UI Kit] --> R[Forge functions]
    Rovo[Rovo agent and MCP tools] --> R
    Ev[Jira issue events] --> R
    R --> Q[Forge queue<br/>sync, intake, slow actions]
    R --> KVS[(Forge storage<br/>settings and job results)]
    R -->|requestJira| Jira[(Jira issues,<br/>JSM requests, comments)]
  end
  R -->|Forge Remote, signed invocation token| API[Happy Morse API<br/>apps/web/app/api/forge]
  Q --> API
  API --> PG[(PostgreSQL + pgvector<br/>one workspace per Jira site)]
  API --> Pipe[Feedback pipeline<br/>analysis, grouping, matching to Jira issues]
```

- **One product, two front ends.** The Jira app calls the same product actions as the web app (`apps/web/lib/product-actions.ts`), so a decision made in Jira is the same record as one made on the web.
- **Permissions follow Jira.** Jira administrators can decide, challenge and send to Jira. Everyone else can read and add feedback.
- **Slow work runs on the Forge queue** (up to 15 minutes): challenges, delivery plans, document generation and imports. The page waits for the result, so nothing hits the 25-second UI limit.
- **Send to Jira** creates the parent epic (or a story or task when the project has no epic type) and its child work items, labelled `happy-morse`, and links them back to the problem.
- **Each Jira site has its own workspace** (`atlassian:<cloudId>`). The API verifies the Forge invocation token (issuer `forge/invocation-token`, audience = this app's ID) before it reads the site from the token, so one site can never reach another site's data.
- **Shared code** in `src/shared/` is an exact copy of the web app's scoring, contracts and review rules. `bun scripts/sync-forge-shared.ts --check` fails CI if a copy is out of date.

## Set up and deploy

You need Node 22 or 24, `npm install -g @forge/cli`, and `forge login` with an Atlassian API token (create one with scopes, choosing the Forge app).

```bash
cd forge
npm install
forge register            # once: writes your app ID into manifest.yml
forge deploy
forge install --site <your-site>.atlassian.net --product jira
```

Then on the Happy Morse server (Vercel):

1. Set `FORGE_APP_ID` to the `app.id` from `manifest.yml` (`ari:cloud:ecosystem::app/...`).
2. Optionally set `FORGE_DEMO_TEMPLATE_ORGANIZATION_ID` for the sample data on the admin page.
3. Run `bun run db:migrate` (migration 0025 adds `atlassian_sites`) and redeploy.

If the server is not at `https://happymorse-customer-intel.vercel.app`, change `remotes[0].baseUrl` in `manifest.yml` and deploy again.

To try it, open Jira, go to **Apps → Happy Morse**. Set up feedback under Jira settings → Apps → Happy Morse → Customer feedback sources, then watch problems appear in the app.

## Development

```bash
npm run typecheck   # tsc
bun test            # scoring, counter-case grounding, CSV, ADF, intake rules and analytics
forge tunnel        # run functions locally against your site
```

## AI disclosure

| Model | Where | Role |
| --- | --- | --- |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) via Forge LLMs, hosted by Atlassian | Forge (`src/challenge.ts`) | Counter-case in Jira, one call per challenge. It is reused at 0 calls when the evidence is unchanged. Token counts are shown under the counter-case. Override the model with the Forge variable `HM_LLM_MODEL`. |
| Rovo | Atlassian | The agent's conversation. It calls the actions above and uses only what they return. |
| Gemma 4 and Gemini Embedding 2 (Gemini API) | Happy Morse server | The existing feedback pipeline: analysis, embeddings and matching (see `docs/challenge-before-you-decide.md`). |

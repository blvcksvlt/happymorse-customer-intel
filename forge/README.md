# Happy Morse for Jira (Forge app)

Happy Morse for Jira turns customer feedback into decisions inside Jira. Feedback arrives from Jira Service Management tickets, from a "Customer feedback" issue type or form in any Jira project, or from a CSV file. Happy Morse groups it into customer problems, ranks them by revenue and severity, helps the team decide, and sends the decision to Jira as an epic with child work items. Every screen is built with Atlassian UI Kit components.

## Where it lives in Jira

- **Apps → Happy Morse** (a full app page with its own navigation):
  - **Home**: what needs a decision, and trends for a chosen date range (last 3 days, this week, last week, last 30 days or custom) against the period before: customer demand and growing problems.
  - **Decision Inbox**: every customer problem, filtered by **Needs a decision**, **Decided** (committed, not now or declined) or **All** and sorted by what needs you most, revenue, companies, growth or newest, with a short reason on each row. A problem's page has its evidence, checks to answer (possible duplicates, reports that may not fit) and **Ask Happy Morse**, the one place to commit, defer, decline, draft documents, combine it with another problem and **Create Jira work** (an epic with child work items), with suggestions that follow where the problem stands. Every change is confirmed first.
  - **Customer Feedback**: every report and conversation with its analysis and where it was placed. Move, retry or delete a report, or add one by hand.
  - **Product Backlog**: Jira issues with the customer demand behind each one. **Sync Jira** chooses the projects Happy Morse reads.
  - **Artifacts**: every document (PRD, problem brief, user stories, acceptance criteria). Edit, revise with Happy Morse, download as PDF or Word, and **Send to Jira**.
  - **Settings** (Jira administrators): customer feedback sources and sample data.
- **Issue panel ("Customer evidence")**: which customers ask for the issue, and what they said.
- **Rovo agent "Happy Morse"** and **rovo:mcp** tools: rank the backlog by customer impact, show an issue's evidence, and list customer problems not in Jira yet. Deciding and creating Jira work happen in the app.

## How customer feedback gets in

1. **Jira Service Management**: choose service projects under Customer feedback sources. Every request becomes a report. The customer is taken from the JSM organization, then the email domain, then the reporter.
2. **Customer feedback issue type or form**: any issue whose type is "Customer feedback", or that carries the label `customer-feedback`, is imported. A Jira form can create these issues. Lines like `Company: Acme`, `ARR: 120000` or `Segment: Enterprise` in the description fill in the customer.
3. **CSV file**: **Add feedback** in Customer Feedback.

Saving the sources imports the last 365 days. After that, issue events bring new feedback in as it arrives. Feedback issues are never treated as backlog work.

## How it works

```mermaid
flowchart LR
  subgraph Atlassian["Atlassian (Forge)"]
    UI[App page and issue panel<br/>UI Kit] --> R[Forge functions]
    Rovo[Rovo agent and MCP tools] --> R
    Ev[Jira issue events] --> R
    R --> Q[Forge queue<br/>sync, intake, slow actions]
    R --> KVS[(Forge storage<br/>settings and job results)]
    R -->|requestJira| Jira[(Jira issues,<br/>JSM requests)]
  end
  R -->|Forge Remote, signed invocation token| API[Happy Morse API<br/>apps/web/app/api/forge]
  Q --> API
  API --> PG[(PostgreSQL + pgvector<br/>one workspace per Jira site)]
  API --> Pipe[Feedback pipeline<br/>analysis, grouping, matching to Jira issues]
```

- **One product, two front ends.** The Jira app calls the same product actions as the web app (`apps/web/lib/product-actions.ts`), so a decision made in Jira is the same record as one made on the web.
- **Permissions follow Jira.** Jira administrators can decide, change settings and send to Jira. Everyone else can read and add feedback.
- **Slow work runs on the Forge queue** (up to 15 minutes): recommendations, delivery plans, document generation and imports. The page waits for the result, so nothing hits the 25-second UI limit.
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
2. Optionally set `FORGE_DEMO_TEMPLATE_ORGANIZATION_ID` for the sample data in Settings.
3. Run `bun run db:migrate` (migration 0025 adds `atlassian_sites`) and redeploy.

If the server is not at `https://happymorse-customer-intel.vercel.app`, change `remotes[0].baseUrl` in `manifest.yml` and deploy again.

To try it, open Jira, go to **Apps → Happy Morse**. Set up feedback in **Settings → Customer feedback sources**, sync your backlog with **Sync Jira** in Product Backlog, then watch problems appear.

## Development

```bash
npm run typecheck   # tsc
bun test            # scoring, CSV, ADF, intake rules, inbox and Home trends
forge tunnel        # run functions locally against your site
```

## AI disclosure

| Model | Where | Role |
| --- | --- | --- |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) via Forge LLMs, hosted by Atlassian | Forge (`src/inbox-agent.ts`) | Ask Happy Morse in the Decision Inbox: answers questions about the customer reports and proposes one action from a fixed list of real actions. Plain commands ("commit this", "write a PRD") are matched in the page without the model (`src/frontend/app/commands.ts`), so deciding works even when the model is unavailable. Override the model with the Forge variable `HM_LLM_MODEL`. |
| Rovo | Atlassian | The agent's conversation. It calls the actions above and uses only what they return. |
| OpenAI models chosen in DIE Console (today `gpt-6.2-sol`, `gpt-6-luna`, `gpt-6.1-terra` and `text-embedding-3-small`) | Happy Morse server | Reading and matching feedback, grouping it into problems, recommendations, decision reconsideration, documents and Jira work plans. |

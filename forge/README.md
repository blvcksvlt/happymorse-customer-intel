# Happy Morse for Jira (Forge app)

Happy Morse for Jira ranks Jira work by customer evidence. It shows which customers asked for an issue, how much revenue they bring, and how severe and how recent their reports are. Before the team commits to an issue, it also argues the other side.

- **Issue panel ("Customer evidence")**: the issue's impact score, the customers and ARR behind it, why it scores that way, and the strongest customer quotes. **Challenge before committing** runs plain evidence checks (no AI) and then asks a Claude model hosted by Atlassian for the strongest honest case against committing now. Ticking "I've weighed these points" adds a summary comment to the issue.
- **Project page ("Customer-ranked backlog")**: the project's open issues ranked by customer impact, plus the customer problems found in feedback that no Jira issue covers yet. **Challenge and commit** creates a Jira issue with the evidence. It only works after the challenge has been weighed for exactly the current evidence.
- **Rovo agent "Happy Morse"** with six actions: rank the backlog, show the evidence for an issue, challenge an issue, list problems not yet in Jira, challenge a problem, and create a Jira issue for a problem (only after the user confirms they weighed the challenge).
- **rovo:mcp** exposes the five read-only actions as MCP tools, so other agents (Rovo, Claude, IDE agents) can use them.
- **Admin page** (Apps, then Happy Morse): choose which projects to read, load the demo, and import customer feedback from CSV.

## How it works

```mermaid
flowchart LR
  subgraph Atlassian["Atlassian (Forge)"]
    UI[Issue panel / project page / admin page] --> R[Forge functions]
    Rovo[Rovo agent and MCP tools] --> R
    R --> Score[Impact score and evidence checks<br/>shared code, runs in Forge]
    R --> LLM[Forge LLMs: Claude<br/>counter-case]
    R --> KVS[(Forge storage<br/>challenges and settings)]
    R -->|requestJira| Jira[(Jira issues)]
  end
  R -->|Forge Remote, signed invocation token| API[Happy Morse API<br/>apps/web/app/api/forge]
  API --> PG[(PostgreSQL + pgvector<br/>one workspace per Jira site)]
  API --> Pipe[Feedback pipeline<br/>analysis, grouping, matching to Jira issues]
```

- **Jira is the backlog.** On install, every hour, and on every issue event, the app sends issues to Happy Morse as existing work. This replaces the Linear sync. Customer feedback is then matched to real Jira issues by the existing pipeline: embeddings, a matcher, and an independent verifier.
- **Ranking runs in Forge.** The backend returns raw evidence only. `src/shared/` holds exact copies of the web app's `impact.ts` and `evidence-health.ts`, so Jira and the web app always agree. `bun scripts/sync-forge-shared.ts --check` fails CI if a copy is out of date.
- **The counter-case runs in Forge** on Forge LLMs (Claude, hosted by Atlassian). Only evidence that the backend already holds is sent, at most 25 reports cut to 400 characters each. Risks that cite reports the model was not given are dropped. If the model is unavailable, the rule checks are still shown, and the person is never blocked.
- **Each Jira site has its own workspace** (`atlassian:<cloudId>`). The API verifies the Forge invocation token (issuer `forge/invocation-token`, audience = this app's ID) before it reads the site from the token, so one site can never reach another site's data.
- **Background work** (full sync, demo load) runs on a Forge queue, so it is not bound by the 25-second UI limit.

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
2. Optionally set `FORGE_DEMO_TEMPLATE_ORGANIZATION_ID`. Without it, the demo workspace (`DEMO_ORGANIZATION_ID`) is used. It must already be processed (`bun run demo:reset`, then wait for the pipeline).
3. Run `bun run db:migrate` (migration 0025 adds `atlassian_sites`) and redeploy.

If the server is not at `https://happymorse-customer-intel.vercel.app`, change `remotes[0].baseUrl` in `manifest.yml` and deploy again.

To try it, open Jira, go to **Apps**, then **Happy Morse**, pick a project and click **Load demo**. Then open that project's **Customer-ranked backlog** page, or any demo issue.

## Development

```bash
npm run typecheck   # tsc
bun test            # scoring, counter-case grounding, CSV and ADF helpers
forge tunnel        # run functions locally against your site
```

## AI disclosure

| Model | Where | Role |
| --- | --- | --- |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) via Forge LLMs, hosted by Atlassian | Forge (`src/challenge.ts`) | Counter-case in Jira, one call per challenge. It is reused at 0 calls when the evidence is unchanged. Token counts are shown under the counter-case. Override the model with the Forge variable `HM_LLM_MODEL`. |
| Rovo | Atlassian | The agent's conversation. It calls the actions above and uses only what they return. |
| Gemma 4 and Gemini Embedding 2 (Gemini API) | Happy Morse server | The existing feedback pipeline: analysis, embeddings and matching (see `docs/challenge-before-you-decide.md`). |

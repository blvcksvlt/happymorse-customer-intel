# Happy Morse for Jira

**Codegeist 2026 · Category: Apps for Business Teams · Bonus prizes: Best Agents (Rovo), Best app with Atlassian MCP**

- **Install link:** `INSTALL_LINK`
- **Demo video:** `YOUTUBE_LINK`

## The problem

Customer feedback is scattered across support tickets, sales call notes, survey comments and spreadsheets. Product decisions happen in Jira. Nobody connects the two, so teams guess which problems matter, and customers keep asking for things that never get built.

Product managers, customer success, support and leadership all ask the same questions: *What are customers asking for? How much revenue is behind it? Are we already working on it?* Answering them today means reading hundreds of tickets by hand.

## What Happy Morse does

Happy Morse reads customer feedback inside Jira and turns it into decisions and Jira work.

1. **Collects feedback** from Jira Service Management requests, issues labelled `customer-feedback` in any project, and CSV files (sales notes, surveys, reviews).
2. **Understands each report:** the underlying problem, severity, urgency, sentiment, product area and the customer's revenue.
3. **Groups reports into customer problems** and ranks them by the companies and revenue behind them.
4. **Matches problems to your existing Jira work**, so you can see what's planned, what's in progress and what shipped.
5. **Asks you to decide** in the Decision Inbox: commit, not now (with a rule for when to revisit) or decline, each with the evidence behind it.
6. **Writes the documents each team needs**, with every claim linked to the customer reports behind it:
   - Product: Opportunity Brief, PRD, User Stories, Acceptance Criteria, Bug Report
   - Business: Business Case
   - Customer success: Customer Update
   - Support: Support Article
   - Marketing: Release Notes
   - Sales: Sales Talk Track
7. **Creates the Jira work:** a parent issue with child issues, reviewed before anything is created, with the customer evidence attached.
8. **Closes the loop:** it shows what shipped and which companies to tell, and flags finished work that customers still report.

## Where it appears in Jira

| Place | What it does |
|---|---|
| **Apps → Happy Morse → Home** | Headline numbers (decisions waiting, new reports, revenue asking for fixes, demand with no plan), what to work on next, demand against the plan, product areas, segments, and what shipped. Daily to quarterly date ranges. |
| **Decision Inbox** | One ranked list of questions to answer. Each problem's page shows its customers, documents, Jira work and history, plus **Ask Happy Morse** for questions and actions. |
| **Customer Feedback** | Every report with its analysis. Import a CSV, add a report by hand, or move a report to another problem. |
| **Product Backlog** | Jira issues ranked by the customer demand behind them. |
| **Artifacts** | Every document. Edit, revise with Happy Morse, download as PDF or Word, or attach to a Jira issue. |
| **Settings** | Where feedback comes from, which Jira projects hold your work, sample data, and clearing all data. |
| **Customer evidence issue panel** | On any Jira issue: which customers asked for it, their revenue, and what they said. |
| **Get started** (Manage apps) | A two-step setup right after install. |
| **Rovo agent "Happy Morse"** | Ranks a project's backlog by customer impact, shows the customers behind an issue, and lists what customers ask for that isn't in Jira yet. |

## Testing instructions for judges

You need a Jira Cloud site where you're a site admin. The app works with Jira alone. Jira Service Management and Rovo are optional.

### 1. Install
1. Open the install link above, choose your site and **Jira**, and approve.
2. In Jira, go to **Apps → Manage apps**, find Happy Morse and click **Get started**, or open **Apps → Happy Morse**.

### 2. Add data (choose one)

**Option A, fastest: sample data**
1. Create any Jira software project, for example a Kanban project called "Demo" (key `DEMO`).
2. In **Apps → Happy Morse → Settings → Sample data**, pick that project and click **Load sample data**.
3. In about a minute you'll have about 60 customer reports grouped into problems, a sample backlog created as Jira issues in your project, and decisions to make.

**Option B, realistic: the Fieldline demo company.** These are the same files used in the video. They're in [`demo-data/fieldline/`](demo-data/fieldline/).

| File | Where it goes |
|---|---|
| `fieldline-product-board.csv` | A Jira software project (Kanban), imported with **Settings → System → External system import → CSV**. Date format `yyyy-MM-dd HH:mm`. Map Created to Date Created and Updated to Date Modified; every other column maps to the field with the same name. |
| `fieldline-help-desk.csv` | A Jira Service Management project, imported the same way. Map Summary, Description, and Created to Date Created. |
| `fieldline-feedback-spreadsheet.csv` | **Happy Morse → Customer Feedback → Import CSV**. Do this first: it carries each company's revenue. |

Then in **Happy Morse → Settings**:
- **Customer feedback → In a help desk:** pick the service project and click **Save and import**.
- **Customer feedback → Mixed in with work:** click **Import labelled issues now**.
- **Your Jira work:** pick the software project and sync.

Happy Morse analyzes and groups the reports in a few minutes. A banner shows while it's organizing.

**Option C, your own data:** connect your own help desk project or label issues `customer-feedback`, or import a CSV with at least the columns Feedback, Customer name and Company. A sample CSV can be downloaded from the import screen.

### 3. Try it
1. **Decision Inbox:** open the top question, read the evidence, then ask Happy Morse something like "Who is affected most?"
2. **Commit** the problem, open **Documents**, and generate a PRD or a Customer Update.
3. **Create Jira work:** review the plan, create it, then open the new Jira issue to see the **Customer evidence** panel.
4. **Home:** switch the date range to *Last 30 days* or *Last month*.
5. **Rovo (optional):** if Rovo is on for your site, open Rovo chat, choose the **Happy Morse** agent and ask "What are customers asking for that isn't in Jira yet?"

To start over, use **Settings → Clear data**. It removes everything Happy Morse stored and leaves your Jira issues untouched.

## How it meets the technology requirement

Happy Morse is a Forge app (`forge/manifest.yml`, Node.js 22 runtime, UI Kit only) that integrates with **Jira**, **Jira Service Management** and **Rovo**.

| Forge module | Used for |
|---|---|
| `jira:globalPage` | The app: Home, Decision Inbox, Customer Feedback, Product Backlog, Artifacts, Settings |
| `jira:adminPage` (`useAsGetStarted`) | The Get started setup |
| `jira:issuePanel` | Customer evidence on every issue |
| `rovo:agent` | The Happy Morse agent in Rovo chat |
| `action` (Rovo actions) | Rank backlog by customer impact, get customer evidence for an issue, list customer problems not in Jira |
| `rovo:mcp` | The same three tools exposed through the Atlassian MCP server |
| `llm` (Forge LLMs) | Ask Happy Morse in the Decision Inbox |
| `trigger` | Install and upgrade, and Jira issue created, updated and deleted (new feedback and backlog changes arrive on their own) |
| `scheduledTrigger` | Hourly backlog sync |
| `consumer` (Forge queue) | Imports, sample data and long-running work |
| `remotes` (Forge Remote) | The Happy Morse service that runs the analysis pipeline |

Jira APIs are used to read projects, issues and service requests, and to create issues and links. Forge storage holds each site's settings.

## Bonus prizes

**Best Agents (Rovo).** The `rovo:agent` "Happy Morse" uses three reusable `action` modules that any Rovo agent can call as tools:
- `rank-backlog-by-customers`: ranks a project's Jira issues by the customers and revenue asking for them.
- `get-issue-customer-evidence`: the customers, revenue and quotes behind one issue.
- `list-unplanned-customer-problems`: customer problems with no Jira work yet.

**Best app with Atlassian MCP.** The `rovo:mcp` module exposes the same three tools through the Atlassian MCP server, so third-party agents (Claude, Cursor, ChatGPT and others) can ask Jira what customers need.

## Architecture and data

- The Jira side runs on Forge: UI Kit pages, resolvers, triggers, the Forge queue and Forge storage.
- Feedback analysis, grouping and documents run on the Happy Morse service (`apps/web`, hosted on Vercel), reached through **Forge Remote**. Every call carries a Forge invocation token that the service verifies.
- Each Jira site gets its own isolated workspace in PostgreSQL with pgvector. One site can never read another site's data.
- Admin-only actions (deciding, changing settings, creating Jira work, clearing data) check that the user is a Jira administrator.

## AI used

| Model | Where | Role |
|---|---|---|
| Claude via Forge LLMs | Forge | Ask Happy Morse in the Decision Inbox. Plain commands such as "commit this" or "write a PRD" also work without the model. |
| Rovo | Atlassian | The agent conversation, using only what the Happy Morse actions return. |
| OpenAI models, configured on the service | Happy Morse service | Reading and grouping feedback, matching it to Jira work, recommendations, documents and Jira work plans. |

## Repository

- `forge/`: the Forge app ([details](forge/README.md))
- `apps/web/`: the Happy Morse service behind Forge Remote
- `packages/`: analysis pipeline, Jira integration, database and AI engine
- `demo-data/`: sample and Fieldline demo data

To run it yourself, see [docs/development.md](docs/development.md) and [docs/deploy.md](docs/deploy.md).

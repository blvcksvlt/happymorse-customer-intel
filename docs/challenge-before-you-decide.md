# Challenge before you decide

**English summary.** Happy Morse groups customer feedback into customer problems and ranks them. When a product manager clicks **Commit** on a problem, the app now stops and shows a short challenge first. Plain rules (no AI) check how strong the evidence is, for example whether it all comes from one customer, one segment or one channel, whether it is stale, or whether one account carries most of the revenue. Then one AI call writes the strongest honest case *against* committing now, citing the reports it relies on. The PM has to tick "I've weighed these points" before Commit works. The server enforces the same rule, and new evidence makes the PM look again.

This feature is new work on top of the existing Happy Morse codebase. Everything in this document is about that feature.

## Where the code is

| Part | Path |
| --- | --- |
| Evidence-health rules (pure, no AI) | `packages/challenge/src/evidence-health.ts` |
| Challenge service: run, acknowledge, enforce | `packages/challenge/src/service.ts` |
| Tests | `packages/challenge/src/*.test.ts` |
| Offline demo on a CSV | `packages/challenge/scripts/demo.ts` |
| API | `apps/web/app/api/challenge/route.ts` |
| Commit guard | `apps/web/app/api/product/route.ts` (`case "decide"`) |
| Panel in the Commit flow | `apps/web/components/challenge-panel.tsx`, `packages/design-system/src/modules/challenge-panel.module.css` |
| AI task, prompt and output schema | `packages/die/src/{contracts,defaults,runtime}.ts` (`decision.challenge`) |
| Audit table | `packages/database/drizzle/0024_decision_challenges.sql` |

## How it works

```mermaid
flowchart LR
  PM([Product manager]) -->|clicks Commit| Panel[Challenge panel]
  Panel -->|POST /api/challenge run| Service[Challenge service]
  Service --> Evidence[(Customer evidence<br/>PostgreSQL)]
  Service --> Rules[Evidence-health rules<br/>no AI, free]
  Rules --> Service
  Service -->|same evidence as last time?| Reuse{Reuse}
  Reuse -->|yes: 0 tokens| Panel
  Reuse -->|no| DIE[DIE runtime<br/>task decision.challenge]
  DIE -->|1 call| LLM[Gemma 4 31B, open-weight<br/>Gemini API free tier]
  LLM --> Guard[Citation guard<br/>drops risks citing unknown reports]
  Guard --> Store[(decision_challenges<br/>findings, tokens, model)]
  Store --> Panel
  Panel -->|ticks 'I've weighed these points'| Ack[POST /api/challenge acknowledge]
  Ack --> Commit[Commit]
  Commit -->|server checks: acknowledged and evidence unchanged| Decision[(Decision History)]
```

1. **Evidence-health rules.** Eleven checks run on the problem's evidence: too few reports, one customer, few customers, one account holding most of the ARR, one segment, nothing new for 60 days, all reports in a 3-day burst, one channel, low analysis confidence, unknown revenue, and a single "critical" report. Each finding says why it matters and what to check. The result is rated *solid*, *mixed* or *thin*. These rules never recommend a decision.
2. **Counter-case.** One model call receives the problem, its impact figures, the rule findings and up to 25 reports, each cut to 400 characters. It returns the case against committing, up to 4 risks with cited report keys (E1, E2, ...), up to 3 questions to answer first, and what new evidence would change the case. If the evidence is strong, it is told to say so and not invent doubt.
3. **Guards.** Output is validated against a schema. A risk citing a report the model wasn't given is removed, and the panel says how many were removed. If no model is configured or the provider fails, the panel still shows the rule checks and says the AI part is unavailable. The PM is never blocked by an AI outage.
4. **Human checkpoint.** Commit is disabled until the PM ticks the box. Every Commit asks again, even for evidence seen before. On the server, `decide` with `accepted` is refused (HTTP 409) unless the challenge was acknowledged and the evidence hasn't changed since. Not now and Decline are not gated, because they keep the problem open.
5. **Audit.** Each challenge is stored with its findings, counter-case, model, provider, token counts, who acknowledged it and when, and the decision it led to.

## Human judgment

| The agent does | The human decides |
| --- | --- |
| Gathers the evidence behind a problem and checks how it is spread | Whether the evidence is good enough |
| Writes the strongest case against committing, with citations | Whether that case is convincing |
| Shows what would change the case | Whether to commit, wait, or decline |
| Records what was shown and the tokens it cost | Confirms they weighed it before Commit unlocks |

Why: committing a team to a problem costs weeks of work. Ranking tools make a problem look certain, and AI summaries make it look more certain still. The cheapest moment to catch a weak case is just before Commit. The agent argues the other side but never decides. The checkbox is the moment the PM takes ownership.

## AI disclosure

| Model | Provider and plan | Role | Calls and tokens per run |
| --- | --- | --- | --- |
| Gemma 4 31B (`gemma-4-31b-it`), open-weight | Google AI Studio (Gemini API), free tier | `decision.challenge`: writes the counter-case | 1 call per Commit attempt, 0 when the evidence is unchanged. About 1,500 to 4,500 input tokens and 200 to 500 output tokens, bounded by the 25-report and 400-character caps. The exact counts are stored per run in `decision_challenges.input_tokens` and `output_tokens` and shown in the panel. |
| Evidence-health rules | none | Rule checks | 0 calls, 0 tokens |

The rest of Happy Morse runs through the same DIE runtime, with one free Google AI Studio key:

| Model | Plan | Tasks | Calls per run |
| --- | --- | --- | --- |
| Gemma 4 31B (`gemma-4-31b-it`), open-weight | Gemini API, free tier | Feedback analysis and extraction, feedback / feature / work item matching, product memory interpretation, opportunity synthesis and recommendation, decision reconsideration, opportunity brief, PRD, user stories, acceptance criteria, bug report, artifact revision, delivery ticket plan | 1 to 2 per feedback report on import; 1 per document or decision action |
| Gemma 4 26B A4B (`gemma-4-26b-a4b-it`), open-weight | Gemini API, free tier | The three verification tasks (feedback match, opportunity match, work item). A different model from the matcher, so the second check is independent | 1 per proposed match |
| Gemini Embedding 2 (`gemini-embedding-2`), proprietary | Gemini API, free tier | `retrieval.embedding` (no open-weight embedding model is offered free by a provider the app supports) | 1 per feedback report and per backlog item |

DIE logs every call with its model and token counts in `die_runs`. Identical inputs are reused at 0 tokens.

Development tool: Claude Code (Claude Opus 5.5, Anthropic) was used as a coding assistant to write this feature. It is not part of the running agent.

Free-tier limits change. See [Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits). Gemma's free tier allows about 16K tokens per minute per model, so the first import of the 60 demo reports takes around half an hour.

## Responsible AI

- **Data.** Only synthetic demo data: invented companies, people and feedback (`demo-data/`). No personal data of real third parties.
- **Privacy.** Only the problem, its impact numbers and capped report text are sent to the model. No emails, user IDs or workspace names. Rows are isolated per workspace by PostgreSQL row-level security.
- **Known limitations.** The rules use fixed thresholds (`healthThresholds`), so they can be too strict for a small B2B customer base or too loose for a consumer app. ARR concentration needs ARR data. The counter-case sees at most 25 reports, the most recent ones. The model can still misread a report even when its citation key is valid, so the panel tells the PM to check the cited reports.
- **Bias.** The evidence reflects who complains through which channel. Large accounts and vocal segments are over-represented, which is exactly what the segment, channel and ARR checks point out. The model can echo the framing of the problem title, so it receives the rule findings as independent input.
- **Failure cases.** If the provider is down or rate-limited, the AI part is marked unavailable and the rule checks still show. If the model returns invalid JSON, the DIE runtime retries and then falls back to the next configured model. If the evidence changes after acknowledgment, Commit is refused until the PM looks again. A PM can still tick the box without reading. The feature makes skipping a visible, recorded choice, not an impossible one.

## Time saved

**Before:** to sanity-check a problem before committing, a PM opens each report, notes the customers, segments, dates and ARR in a sheet, and asks a colleague to argue the other side. For a problem with about 10 reports, that takes about 30 to 45 minutes, and it is usually skipped.
**After:** the checks and the counter-case appear in about 2 to 5 seconds when Commit is clicked. Reading them takes about 2 minutes.
**Estimate:** about 30 minutes saved per committed problem. More importantly, the check now happens every time instead of rarely. These are estimates, not measurements. Time a run with the demo data to replace them.

## Try it

**Without any account or key (rule checks only):**

```bash
bun install
bun run --cwd packages/challenge demo ../../demo-data/field-service-feedback.csv --match "gate" --today 2026-12-15
bun test --cwd packages/challenge
```

**Full app:** see the setup section in the README. After setup, open a customer problem, click **Commit**, read the panel, tick the box and commit. The challenge is stored in `decision_challenges`.

Set `CHALLENGE_REQUIRED=false` to turn the server guard off, for example while loading demo data.

# Happy Morse — Product To-Dos

Goal: move Happy Morse from "an interesting AI pipeline" to "something a PM opens every Monday".
Keep what works: feedback as evidence, PM in control, no silent Linear writes, existing-work matching, Product Memory with reconsideration.

Priority key: **P0** = do first (the top three) · **P1** = next · **P2** = before scaling integrations · **Ops** = open housekeeping from the September 2026 audit.

---

## P0 — Rank Opportunities by impact

Problem: nothing answers "what should I look at first?"; the Inbox rule (3+ items / 2+ companies / high severity) is binary, so almost everything ends up "needs review".

- [x] Define an impact score: affected companies × total ARR × max severity/urgency × recency × trend (see structured customer data below for ARR).
- [x] Compute the score in `refreshOpportunity` (`packages/product-intelligence/src/mutations.ts`) and store it on the Opportunity with its inputs, so the ranking is explainable.
- [x] Track evidence over time (e.g. counts per week) to detect growth ("doubled in the last 2 weeks").
- [x] Make a ranked Opportunities list the default home page.
- [x] Replace the binary Inbox with a ranked "what changed" feed: new problems, growing problems, decisions to revisit, critical one-off bugs.
- [x] Surface critical/immediate one-off feedback even when it matches nothing (today a single critical bug is invisible).

Done when: a PM opening the app sees the most important problems first and can see why each is ranked where it is.

## P0 — Replace pairwise creation with clustering

Problem: Opportunities only form when two items happen to match, results depend on arrival order (HM-TEST-001 was left out), value appears slowly after a big import, and duplicates/fragments are likely.

- [x] Keep instant attach-on-arrival to existing Opportunities and existing work.
- [x] Add a scheduled batch job that clusters all unassigned product-relevant feedback per workspace and proposes or refreshes themes.
- [x] Run the clustering job immediately after a large import so a new workspace shows themes the same day.
- [x] Deduplicate proposed themes against existing Opportunities and Linear issues before creating anything.
- [x] Keep the independent verification and deterministic policy gates for creating Opportunities from clusters.
- [x] Backfill: attach previously unassigned feedback that fits an existing Opportunity.

Done when: importing the same feedback in any order produces the same Opportunities, with no orphaned items.

## P0 — Merge, split, and move-evidence controls

Problem: when the AI creates duplicates or wrong groupings, a PM cannot fix them, which erodes trust in the whole list.

- [x] Merge two Opportunities (keep one, move evidence, keep both decision histories in Product Memory).
- [x] Split an Opportunity by selecting feedback to move into a new one.
- [x] Move or detach a single feedback item from an Opportunity or linked work item.
- [x] Record each correction (who, when, why) and exclude corrected pairs from future automatic matching.
- [x] Refresh scores and Neo4j/vector data after every correction.

Done when: any grouping mistake can be corrected in two clicks and stays corrected.

---

## P1 — Group match reviews and use plain language

Problem: individual yes/no match cards make the PM do the AI's housekeeping; at real volume they will be ignored.

- [x] Group pending reviews by suggested target ("8 items might belong to Bulk invoice updates": accept all / review individually).
- [x] Move match reviews out of the decision feed into a separate, lower-priority "Needs sorting" queue.
- [x] Rename engineering terms in the UI: "DIE match review", "Verifier: FAIL", "semantic indexing failed", "Emerging", "match confidence 0%".
- [x] Hide confidence and verifier details behind a "Why?" link.
- [x] Lead each Opportunity with a PM sentence: "6 customers worth $640k ARR are blocked on bulk invoice updates; already in the Linear backlog, unscheduled."

Done when: a week of feedback can be sorted in a few grouped actions, with no internal jargon on screen.

## P1 — Structured customer data

Problem: ARR is free text ("Enterprise · $140k ARR"), so revenue and segments cannot be aggregated.

- [x] Add structured fields: ARR (number + currency), segment, plan, account ID.
- [x] Map these columns in CSV import, and parse existing free-text values where possible.
- [x] Show total ARR, segment mix, and company count on every Opportunity.
- [ ] Later: sync accounts from a CRM (HubSpot or Salesforce) instead of per-feedback values.

Done when: every Opportunity shows total affected ARR and segment breakdown, and ranking uses them.

## P1 — Close the Linear loop

Problem: feedback silently attaches to Linear issues and the PM never sees the payoff.

- [x] Show demand on linked work in Happy Morse: "ABC-123 — 7 customer requests, $420k ARR, status Backlog".
- [x] Add a PM-approved action to push an evidence summary to the Linear issue (comment or attachment) and update it as evidence grows.
- [x] Add "Create Linear issue" on accepted Opportunities (the API already supports it; the button only exists on approved artifacts).
- [x] Flag demand on completed issues as a possible regression or unmet need.

Done when: engineers and leadership see customer demand inside Linear without leaving it.

## P1 — Artifacts: invest in traceability, not more types

Problem: evidence-based PRDs are easy to replicate; the edge is traceability.

- [x] Add inline citations in artifacts linking to the exact feedback, customer, and ARR.
- [x] Include linked Linear issues and relevant Product Memory decisions in generated artifacts.
- [x] Flag statements that are not backed by evidence as Open Questions automatically.
- [x] Do not add new artifact types until citations exist.

Done when: every claim in a generated artifact can be traced to a real customer or record in one click.

---

## P2 — One continuous feedback source

Problem: manual entry and CSV only work for demos.

- [x] Add one continuous source first: Intercom or Slack.
- [x] Split long input (conversations, call transcripts) into individual feedback items, each linked back to the source.
- [ ] Optionally treat Linear issues with a "customer-feedback" label as feedback, not only as existing work.
- [ ] Later: Zendesk, Gong, Jira.

Done when: feedback flows in daily without manual upload, and one call with five problems becomes five pieces of evidence.

## P2 — Simplify the data layer (pgvector)

Problem: copying data from Postgres into Neo4j causes sync gaps, silent failures, workspace-filtering workarounds, and extra operations. Only similarity search and shallow lookups use Neo4j today.

- [x] Add `vector(1536)` columns with HNSW indexes for feedback, Opportunities, and product context; backfill from stored embeddings.
- [x] Rewrite `retrieveGraphContext` (`packages/product-intelligence/src/graph.ts`) as one SQL query with workspace, deleted, and status filters.
- [x] Remove projection code and "semantic indexing" UI wording (`graph_projection_states` is kept as the per-record search status).
- [x] Remove Neo4j configuration and update the README.
- [x] Do this before adding more integrations; keep Neo4j only if real graph analytics are planned.

Done when: feedback is searchable the moment it is saved, and Neo4j is no longer required.

---

## Decision-first experience

Goal: the PM only makes decisions; the product does the housekeeping.

- [x] One "Decisions" screen replacing Home, Product Inbox, What changed, and Needs sorting: a ranked list where each card has one recommended action.
- [x] Suggested fixes instead of manual controls: "Combine?" for duplicates, "Separate it?" for misplaced reports, grouped "Confirm a match" cards.
- [x] Problem page as a one-page brief: headline, why now, strongest quotes (collapsed per company), linked work, automatic recommendation using impact and ARR.
- [x] Accept drafts a cited brief and offers a Linear issue; Not now suggests a revisit rule; Reject asks for a reason.
- [x] Remove knobs: "Group feedback now", per-record "Searchable"/"Retry indexing", confidence percentages; automatic retries with one setup banner.
- [x] Remove the fake Documents section and the unsaved Settings fields; Settings holds integrations and team.
- [x] Navigation: Decisions, Problems, Feedback, Existing work, History, Settings; documents live inside their problem.
- [ ] Weekly digest in Slack or email ("3 decisions need you").
- [ ] "Notify the customers who asked" when work ships.
- [ ] Wire strategy (focus areas, areas not to focus on) into ranking.

---

## Integrations: close the loop

- [x] Linear: send approved problems and documents as a parent issue with sub-issues (priority from impact, evidence, link back); review and edit before creating; no duplicates on resend.
- [x] Jira Cloud: OAuth, sync issues as existing work (priority, due date, sprint, release), send approved work as an epic with child tickets.
- [x] Notion: publish approved documents as pages; import interview notes as customer feedback.
- [x] Slack: import feedback channels; weekly decision digest.
- [x] AI ticket planning (`delivery.ticket_plan`) with a document-structure fallback.
- [ ] Live-test each integration with real apps (Slack, Jira, Notion, Linear sub-issues).
- [x] Jira: dynamic webhooks (renewed before expiry; hourly sync only where webhooks can't be used).
- [x] Two-way status: problems show ticket progress (done/cancelled); a "Work cancelled" card when the team stops accepted work.

---

## Ops — Open items from the audit

- [ ] Commit the audit fixes (currently uncommitted in the working tree).
- [ ] In DIE Console, assign a different model to `feedback_match.verify`, `opportunity_match.verify`, and `work_item_match.verify` than to `feedback.matching`, so the second check is independent.
- [ ] Update the custom `feedback.matching` prompt (v2) to explain when to use each outcome.
- [ ] Click "Re-check for matches" on HM-TEST-001 to confirm the concurrency fix attaches it to "Bulk invoice status updates".
- [ ] Test end to end in the UI: Stop Processing on items awaiting review, "Retry matching now", attach to a different record, PDF export, CSV import warnings.
- [ ] Test Linear live: incremental sync, stale-sync recovery, webhook signature with a real delivery.
- [ ] Speed up `GET /api/product` (2–3 s per poll; loads the whole workspace each time).
- [ ] Decide on open product questions: per-workspace policies, who may delete feedback, whether review resolutions belong in Product Memory.
- [ ] Rotate the Neon database password shared in chat and update `DATABASE_URL`.

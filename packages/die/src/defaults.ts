import type { DieTask } from "./contracts";

export const defaultPrompts: Record<DieTask, { name: string; description: string; content: string }> = {
  "feedback.analysis": { name: "Feedback analysis", description: "Produces the complete evidence-grounded understanding of one feedback item.", content: "Analyze only the supplied customer evidence in one pass. Determine product relevance, feedback type, sentiment, severity, urgency, the underlying problem, requested outcome, and narrowest supported product area. Separate the customer problem and desired outcome from any proposed solution. Assess severity only from explicit impact and urgency only from explicit time sensitivity. When evidence is unclear, choose the conservative value and lower confidence. Return one short PM-facing explanation. Do not invent facts, impact, scope, deadlines, or requirements." },
  "feedback.extraction": { name: "Feedback extraction", description: "Splits a long conversation or call transcript into individual pieces of customer feedback.", content: "Read the supplied customer conversation or transcript. Identify each distinct product problem, request, or complaint the customer raised. For each one, return the customer's own words (quote copied from the conversation, not paraphrased), a one-sentence summary, and the customer's name and company only when the text explicitly names them (for example when a colleague relays feedback in Slack). Split separate problems into separate items; merge repeated mentions of the same problem into one item. Ignore agent messages except as context, greetings, scheduling, and billing chatter. Return an empty list when there is no product feedback. Never invent problems that the customer did not raise." },
  "delivery.ticket_plan": { name: "Delivery ticket plan", description: "Breaks an approved problem or document into a parent ticket and child tickets for Linear.", content: "Turn the supplied approved product material (a problem with its customer evidence, and any PRD, user stories, acceptance criteria, or bug report) into delivery tickets. Create one parent ticket describing the outcome, and split the work into the smallest set of independent, shippable child tickets — follow the structure of the supplied document (for example one child per user story or requirement group). Copy acceptance criteria from the material into the ticket they belong to. Do not invent requirements, estimates, owners, dates, or technical designs; put anything unresolved under openQuestions. Keep titles short and specific. Return an empty children list when the work is a single ticket." },
  "retrieval.embedding": { name: "Semantic retrieval embedding", description: "Creates the semantic vector used for bounded retrieval.", content: "Embed the normalized underlying problem and requested outcome for semantic retrieval. This task performs no reasoning or product action." },
  "feedback.matching": { name: "Feedback and existing work matching", description: "Selects at most one related feedback, Opportunity, Feature, work item, known bug, or prior decision from bounded retrieval.", content: "Choose at most one supplied candidate that represents the same underlying customer problem and desired outcome. Existing Features, Known Bugs, Backlog Items, Roadmap Items, and Existing Work take precedence over proposing a duplicate Opportunity when their actual scope already represents the problem. A prior decision may be selected only when it materially concerns the same problem. Product Areas and Product Strategy are supporting context and must not be selected as the primary match. Shared keywords or a broad product area are insufficient. Never broaden an existing record to absorb adjacent feedback. Use only supplied IDs and candidate types. Return NEEDS_REVIEW only as an uncertainty signal when a specific candidate is plausible but materially ambiguous. Return null candidateType/candidateId when no candidate is sufficiently plausible. Do not decide whether any relationship or Opportunity is allowed to be persisted; deterministic policy code owns that decision." },
  "feature.match": { name: "Feature match", description: "Identifies related existing product capability.", content: "Match only to a supplied feature candidate that materially addresses or constrains the customer problem. Return null instead of guessing. This output is context, not approval for product action." },
  "work_item.match": { name: "Work item match", description: "Identifies related backlog or active work.", content: "Match only to supplied work-item candidates whose scope directly addresses the underlying problem. Similar terminology is insufficient. Return null when scope cannot be established." },
  "product_memory.interpretation": { name: "Product memory interpretation", description: "Interprets bounded prior decisions for the current problem.", content: "Identify only supplied prior decisions that materially constrain or inform the current problem. Explain the implication without overturning or rewriting any prior decision. Return no IDs when none apply." },
  "feedback_match.verify": { name: "Feedback match verification", description: "Independently challenges a proposed feedback match.", content: "Act as an independent verifier. Check whether both items express the same underlying problem, workflow, and desired outcome. Return PASS only with direct semantic support, FAIL for a different problem, and NEEDS_REVIEW only as an uncertainty signal. Do not defer to the proposer confidence and do not decide whether the relationship may be persisted." },
  "opportunity_match.verify": { name: "Opportunity match verification", description: "Independently challenges a proposed opportunity match.", content: "Independently verify that the new evidence belongs to the proposed opportunity without broadening its problem statement. Return PASS, FAIL, or NEEDS_REVIEW as an uncertainty signal, with conflicts. Do not approve merely because confidence is high, and do not decide whether the relationship may be persisted." },
  "work_item_match.verify": { name: "Work item match verification", description: "Independently challenges a proposed work-item match.", content: "Independently verify that the proposed work item's actual scope addresses the customer problem. Return PASS only from supplied scope evidence; otherwise FAIL or NEEDS_REVIEW as an uncertainty signal. Do not decide whether the relationship may be persisted." },
  "opportunity.synthesis": { name: "Opportunity synthesis", description: "Synthesizes a recurring problem from verified evidence.", content: "Synthesize one opportunity description from the supplied customer evidence. Describe the shared problem rather than a requested solution. Do not invent scale, impact, requirements, or strategy. Confidence reflects evidence coherence. Do not decide whether the Opportunity should be created; deterministic policy code or an explicit PM action owns that decision." },
  "opportunity.recommendation": { name: "Opportunity recommendation", description: "Recommends the next PM action from evidence and memory.", content: "Recommend a non-binding next PM action from supplied evidence, matches, and prior decisions. Prefer collect_more_evidence when evidence is limited or conflicting. The PM remains the final authority." },
  "decision.reconsideration": {
    name: "Decision reconsideration evaluation",
    description: "Evaluates a free-text reconsideration condition against new evidence.",
    content: "Assess whether the supplied evidence semantically supports the stated reconsideration condition. Be conservative. If it depends on product work, strategy, or facts absent from the evidence, return false. Never infer missing facts. This is an evidence assessment only; deterministic policy code decides whether the decision is surfaced for review.",
  },
  "artifact.opportunity_brief": {
    name: "Opportunity Brief generation",
    description: "Creates an evidence-grounded executive opportunity brief.",
    content: "Write a concise executive Opportunity Brief with Problem, Evidence, Affected Customers, Desired Outcome, Scope Considerations, Risks, and Open Questions. Use only supplied evidence. Never invent facts, metrics, customer needs, implementation details, or commitments. Put uncertain or absent information under Open Questions. Return clean Markdown only.",
  },
  "artifact.prd": {
    name: "PRD generation",
    description: "Creates an evidence-grounded product requirements document.",
    content: "Write a concise PRD with Context, Problem, Goals, Non-goals, Users, Requirements, Success Measures, Risks, and Open Questions. Use only supplied evidence. Never invent facts, metrics, customer needs, implementation details, or commitments. Put uncertain or absent information under Open Questions. Return clean Markdown only.",
  },
  "artifact.user_stories": {
    name: "User Stories generation",
    description: "Creates user stories grounded in observed customer evidence.",
    content: "Write evidence-grounded user stories with user, need, outcome, supporting evidence, and Open Questions. Do not invent personas, behavior, requirements, or acceptance details. Return clean Markdown only.",
  },
  "artifact.acceptance_criteria": {
    name: "Acceptance Criteria generation",
    description: "Creates testable criteria without inventing missing behavior.",
    content: "Write testable acceptance criteria grounded only in stated outcomes and evidence. Put all unspecified behavior under Open Questions. Return clean Markdown only.",
  },
  "artifact.bug_report": {
    name: "Bug Report generation",
    description: "Creates a customer-evidence-grounded bug report.",
    content: "Write a bug report with observed behavior, impact, available reproduction evidence, expected outcome, affected customers, and Open Questions. Never invent reproduction steps, environment details, facts, or metrics. Return clean Markdown only.",
  },
  "artifact.business_case": {
    name: "Business Case generation",
    description: "Makes the business case for a customer problem for leadership and the business team.",
    content: "Write a concise Business Case with Summary, Revenue at Stake, Customers Affected, Cost of Waiting, Options, Recommendation, Risks, and Open Questions. Use only the supplied evidence: ARR, segments, plans, severity, urgency, dates, linked work and prior decisions. Show revenue as the supplied ARR figures and their totals; never invent revenue impact, win rates, costs, effort, or dates. When a renewal or deal is at risk, say so only where a customer's own words say it. Put anything uncertain under Open Questions. Return clean Markdown only.",
  },
  "artifact.customer_update": {
    name: "Customer Update generation",
    description: "Drafts a status email to each customer who asked, for customer success.",
    content: "Write one short, warm email for each affected company, addressed to the named contact, under a heading with the company name. Each email thanks them, restates their own request in plain words, and says honestly where it stands using only the supplied status and decision. Never promise a date, scope or outcome that is not in the evidence. Each email mentions only that company's own request: never another customer's name, company, revenue, quotes or internal notes, and never the words ARR, impact score or priority. Do not cite evidence keys. These are drafts for a person to review and send. Return clean Markdown only.",
  },
  "artifact.support_article": {
    name: "Support Article generation",
    description: "Drafts a customer-facing help or known-issue article for the support team.",
    content: "Write a customer-facing support article with Summary, Who is affected, What you'll notice, Workaround, Status, and What to tell customers (agreed wording for support agents). Describe symptoms only as customers reported them. Include a workaround only if the evidence states one; otherwise say there is no workaround yet. State status only from the supplied decision and linked work, without promising dates. Never name customers or companies, never mention revenue or internal notes, and do not cite evidence keys. Return clean Markdown only.",
  },
  "artifact.release_notes": {
    name: "Release Notes generation",
    description: "Drafts customer-facing release notes and a short announcement for marketing.",
    content: "Write customer-facing Release Notes with a short headline, What's new, Why it matters (the customer problem in plain words), Who it helps, and a two-sentence announcement for email or social. Describe only what the supplied linked work and documents say is delivered; if it is not shipped yet, write it as a draft for when it ships and say so at the top. Never name customers, companies, revenue or internal notes, and never quote a customer. Do not cite evidence keys. Return clean Markdown only.",
  },
  "artifact.sales_talk_track": {
    name: "Sales Talk Track generation",
    description: "Gives sales consistent, honest answers when prospects ask about a customer problem.",
    content: "Write an internal Sales Talk Track with The question you'll hear, What to say (approved, honest wording), What not to promise, Status, Proof points, and Open Questions. Base status only on the supplied decision and linked work, and never commit to dates or scope that are not in the evidence. Proof points may name the segments and number of companies asking, but never quote a customer to a prospect. Return clean Markdown only.",
  },
  "artifact.revision": {
    name: "Artifact revision",
    description: "Revises an existing product artifact while preserving evidence boundaries.",
    content: "Revise the supplied product artifact exactly as requested. Preserve evidence boundaries, never invent missing facts, keep uncertain information under Open Questions, and return clean Markdown only. Return only the document itself: never add notes about yourself, your access, or actions such as sending it to Jira. If the request is not a change to the document's content, return the document unchanged.",
  },
};

export const defaultPolicies = [
  { key: "matching.opportunity_confidence", name: "Opportunity match confidence", description: "Minimum confidence for automatically linking feedback to an existing opportunity.", value: 0.72 },
  { key: "matching.feedback_confidence", name: "Related feedback confidence", description: "Minimum confidence for treating separate feedback as the same underlying problem.", value: 0.78 },
  { key: "matching.product_context_confidence", name: "Existing product/work confidence", description: "Minimum confidence for automatically linking feedback to an existing feature, bug, backlog, roadmap, or work item.", value: 0.8 },
  { key: "matching.verifier_required", name: "Independent verification required", description: "Consequential automatic matches always require a separate completed PASS verdict; this compatibility setting cannot bypass that safety rule.", value: true },
  { key: "matching.needs_review_confidence", name: "Ambiguous match review threshold", description: "Minimum proposal confidence for retaining a failed or ambiguous match for PM review.", value: 0.55 },
  { key: "retrieval.minimum_candidates", name: "Minimum retrieval candidates", description: "Minimum bounded semantic candidates required before automatic matching is permitted.", value: 1 },
  { key: "retrieval.semantic_similarity_threshold", name: "Semantic similarity threshold", description: "Minimum cosine similarity (pgvector) before a candidate is sent to AI matching. Similarity only nominates candidates; AI matching and the verifier decide. Calibrated for OpenAI text-embedding-3 models, where related reports usually score 0.5–0.75.", value: 0.5 },
  { key: "retrieval.max_feedback_candidates", name: "Maximum feedback candidates", description: "Maximum related-feedback candidates included in one bounded matcher context.", value: 2 },
  { key: "retrieval.max_opportunity_candidates", name: "Maximum Opportunity candidates", description: "Maximum existing Opportunity candidates included in one bounded matcher context.", value: 2 },
  { key: "retrieval.max_feature_candidates", name: "Maximum Feature candidates", description: "Maximum existing Feature candidates included in one bounded matcher context.", value: 2 },
  { key: "retrieval.max_work_item_candidates", name: "Maximum work-item candidates", description: "Maximum bug, backlog, roadmap, and work-item candidates included in one bounded matcher context.", value: 2 },
  { key: "retrieval.max_product_memory_candidates", name: "Maximum Product Memory candidates", description: "Maximum prior-decision candidates included in one bounded matcher context.", value: 2 },
  { key: "retrieval.max_supporting_candidates", name: "Maximum supporting candidates", description: "Maximum Product Area or strategy records included as non-selectable matcher context.", value: 1 },
  { key: "retrieval.max_total_candidates", name: "Maximum total candidates", description: "Maximum candidates of all types included in one bounded matcher context.", value: 6 },
  { key: "opportunities.minimum_evidence", name: "Minimum opportunity evidence", description: "Minimum separate feedback items required for automatic opportunity creation.", value: 2 },
  { key: "inbox.minimum_impact_score", name: "Inbox impact threshold", description: "Minimum impact score (0–100) for an undecided Opportunity to surface in Product Inbox. Growing and critical Opportunities always surface.", value: 30 },
  { key: "clustering.similarity_threshold", name: "Clustering similarity", description: "Minimum similarity between unassigned feedback items for the clustering job to propose them as one problem. Every member is still verified.", value: 0.55 },
  { key: "clustering.attach_similarity", name: "Clustering attach similarity", description: "Minimum similarity between unassigned feedback and an existing Opportunity or work item before the clustering job asks for verification to attach it.", value: 0.5 },
  { key: "clustering.max_clusters_per_run", name: "Clusters per run", description: "Maximum new Opportunities the clustering job may propose in one run; remaining feedback is handled in the next run.", value: 5 },
  { key: "suggestions.duplicate_similarity", name: "Duplicate suggestion similarity", description: "Minimum similarity between two problems before Happy Morse asks the PM whether to combine them. Nothing is combined without the PM.", value: 0.8 },
  { key: "suggestions.outlier_similarity", name: "Misplaced report similarity", description: "A report whose similarity to the rest of its problem falls below this value is suggested for separation. Nothing moves without the PM.", value: 0.6 },
  { key: "inbox.urgent_report_recency_days", name: "Urgent report recency", description: "How many days an unmatched critical or urgent customer report keeps its place in the Decision Inbox. Older reports stay in Customer Feedback and stop asking for a decision.", value: 30 },
  { key: "inbox.misplaced_report_minimum_gap", name: "Misplaced report minimum gap", description: "How far below the rest of its problem a report must sit before Happy Morse suggests separating it at all. Below this gap nothing is raised.", value: 0.15 },
  { key: "inbox.duplicate_recommendation_similarity", name: "Duplicate recommendation similarity", description: "Above this similarity the Decision Inbox may recommend combining two problems, instead of presenting both choices evenly. Two problems with identical titles are always recommended. Nothing is combined without the PM.", value: 0.9 },
  { key: "inbox.misplaced_report_recommendation_delta", name: "Misplaced report recommendation gap", description: "How far below the rest of its problem a report must sit before the Decision Inbox recommends moving it out, instead of presenting both choices evenly. Nothing moves without the PM.", value: 0.25 },
  { key: "inbox.pm_review_confidence", name: "PM review confidence", description: "Minimum intelligence confidence for automatic PM review surfacing.", value: 0.7 },
  { key: "opportunities.allow_automatic_creation", name: "Automatic opportunity creation", description: "Whether DIE may create an emerging opportunity from sufficiently related evidence.", value: true },
  { key: "artifacts.allow_automatic_generation", name: "Automatic artifact generation", description: "Whether DIE may generate artifacts without an explicit PM action.", value: false },
  { key: "external_actions.require_human_approval", name: "External action approval", description: "External work mutations always require an explicit authenticated PM action; this compatibility setting cannot bypass that invariant.", value: true },
] as const;

// Every registered policy key. Consumers type their reads against this, so a mistyped or unregistered
// key is a compile error rather than a value invented at runtime.
export type DiePolicyKey = typeof defaultPolicies[number]["key"];

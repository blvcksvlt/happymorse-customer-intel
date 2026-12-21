import type { DecisionCard } from "../../shared/contracts";
import { asksForJiraFile, jiraFileReply } from "../../shared/revision-guard";
import type { QuickAction } from "./quick-actions";

// Plain commands typed in Ask Happy Morse ("commit this", "decline, out of scope", "write a PRD",
// "add it to Jira") are matched here by fixed rules, before any AI is asked. They work instantly and
// even when the AI is slow, down or over its usage limit. Anything these rules aren't sure about
// (questions, negations, unusual wording) goes to the AI, which can still only pick from the same list.

export type CommandMatch =
  | { kind: "action"; actionId: string; reason: string }
  | { kind: "menu" }
  | { kind: "reply"; text: string };

const politeness = /^(?:(?:ok(?:ay)?|sure|yes|yeah|alright|great|hey|hi|happy morse)[\s,!.]+)*(?:(?:please|pls|kindly|just|then|now|so)\s+)*(?:(?:can|could|would|will) you\s+|i(?:'d| would) like (?:you )?to\s+|i want (?:you )?to\s+|let'?s\s+|go ahead and\s+|we should\s+|we'll\s+)?(?:please\s+)?/;
const questionStart = /^(?:who|what|why|how|when|where|which|is|are|was|were|does|do|did|has|have|should|shall|could|would|can|will|tell me|explain|show me|summari[sz]e|compare)\b/;
// "Don't commit" must never commit. Strong negations stop every rule; a plain "not" only stops the rules
// that don't already mean no ("not now", "not doing it").
const strongNegation = /\b(?:don'?t|do not|never|no need|stop|cancel|undo|without|instead of)\b/;
const negation = /\b(?:not|no)\b/;

/** Lowercase words only, so punctuation and spacing don't change the match. */
export function normalize(text: string) {
  return text.toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
}

/** The reason after "because", a comma or a dash: "decline, it's out of scope" → "It's out of scope". */
export function reasonFrom(text: string) {
  const match = /(?:\bbecause\b|\bsince\b|\bas\b(?= (?:it|we|this|they|the)\b)|[,:;—–-]\s)\s*(.+)$/i.exec(text.trim());
  const reason = (match?.[1] ?? "").trim().replace(/[.!]+$/, "");
  return reason.length >= 3 ? reason.charAt(0).toUpperCase() + reason.slice(1) : "";
}

type Rule = { test: RegExp; ids: (card: DecisionCard) => string[]; allowNegation?: boolean };

const docRules: Rule[] = [
  { test: /\b(?:prd|prds|product requirements?(?: doc(?:ument)?)?|requirements doc(?:ument)?|spec)\b/, ids: () => ["doc-prd"] },
  { test: /\buser stor(?:y|ies)\b|\bstories\b/, ids: () => ["doc-stories"] },
  { test: /\bacceptance criteria\b/, ids: () => ["doc-criteria"] },
  { test: /\bbug report\b|\bbug ticket\b/, ids: () => ["doc-bug"] },
  { test: /\b(?:problem|opportunity|one[- ]page|1[- ]page)? ?brief\b/, ids: () => ["doc-brief"] },
  { test: /\bbusiness case\b|\bbusiness plan\b|\bcase for (?:leadership|execs?|the business)\b/, ids: () => ["doc-business"] },
  { test: /\bcustomer (?:update|email|emails|reply|replies|message)\b|\b(?:email|write to|update|reply to|tell) (?:the )?customers\b/, ids: () => ["doc-update"] },
  { test: /\bsupport (?:article|doc|macro|reply|answer)\b|\b(?:help|kb|knowledge base|known issue) article\b|\bknown issue\b/, ids: () => ["doc-support"] },
  { test: /\brelease notes?\b|\bchangelog\b|\blaunch (?:announcement|post|email)\b|\bannouncement\b/, ids: () => ["doc-release"] },
  { test: /\b(?:sales )?talk track\b|\bsales (?:script|pitch|answer|wording|enablement)\b|\bbattle ?card\b/, ids: () => ["doc-sales"] },
];

const rules: Rule[] = [
  ...docRules,
  // "Add it to the Jira board" means Create Jira work, or committing first when that is what's listed.
  { test: /\b(?:create|add|send|put|push|move|make|plan|open|raise|file|log)\b.*\b(?:jira|board|tickets?|issues?|epics?|sprint|backlog work)\b|\bjira work\b|\bto jira\b|\bin jira\b/, ids: () => ["send_to_jira", "commit"] },
  { test: /\b(?:merge|combine)\b|\bsame (?:problem|thing|issue)\b|\bsame as\b|\bduplicates?\b|\bduplicate of\b/, ids: (card) => card.kind === "possible_duplicate" ? ["primary"] : ["combine"] },
  { test: /\bkeep (?:both|them|it)? ?(?:separate|apart)\b|\bkeep both\b|\b(?:they'?re|are) different\b|\bdifferent (?:problems?|things?)\b|\bnot the same\b/, ids: (card) => card.kind === "possible_duplicate" || card.kind === "confirm_match" ? ["secondary-0"] : [], allowNegation: true },
  { test: /\b(?:decline|reject|refuse|turn (?:it|this) down|won'?t (?:do|build|fix|make|ship)|will not (?:do|build|fix)|not doing (?:it|this)|not going to (?:do|build)|out of scope|no go|kill (?:it|this)|drop (?:it|this)|say no)\b/, ids: () => ["decline"], allowNegation: true },
  { test: /\b(?:not now|not yet|defer|later|park (?:it|this)|postpone|next quarter|next year|revisit|put (?:it|this) on hold|on hold)\b/, ids: () => ["defer"], allowNegation: true },
  { test: /\b(?:track (?:it|this|them)|track as a problem|make (?:it|this) a problem|turn (?:it|this|them) into a problem)\b/, ids: () => ["track"] },
  { test: /\b(?:commit|work on (?:it|this)|approve|accept|go ahead|do it|let'?s do (?:it|this)|build (?:it|this)|prioriti[sz]e (?:it|this)|ship (?:it|this)|green ?light|start (?:on )?(?:it|this)|take (?:it|this) on|we'?ll do (?:it|this)|yes,? (?:commit|build))\b/, ids: () => ["commit"] },
  { test: /\b(?:dismiss|nothing to do|clear (?:it|this)|ignore (?:it|this)|hide (?:it|this)|skip (?:it|this)|not relevant|no action)\b/, ids: () => ["dismiss", "secondary-0"] },
];

// "Attach the PRD you wrote to the Jira issue" is about a document that exists, not a new one.
const attachVerb = /\b(?:attach|add|put|post|link|send|share|upload|push|move)\b/;
const jiraTarget = /\b(?:jira|issue|ticket|epic|story|[a-z][a-z0-9_]*-\d+)\b/;
const writeVerb = /\b(?:write|draft|create|make|generate|new|another)\b/;

/** An attach action, "ai" when it's about an existing document but nothing listed fits, or null when it isn't. */
function attachMatch(command: string, actions: QuickAction[]): string | "ai" | null {
  if (!attachVerb.test(command) || !jiraTarget.test(command)) return null;
  if (writeVerb.test(command.replace(/\byou (?:wrote|created|made|drafted|generated)\b|\b(?:created|written|made|drafted) (?:earlier|before|already)\b/g, ""))) return null;
  const named = docRules.filter((rule) => rule.test.test(command)).flatMap((rule) => rule.ids({} as DecisionCard)).map((id) => `attach-${id}`);
  const attachable = actions.filter((action) => action.id.startsWith("attach-"));
  if (named.length === 1) return attachable.some((action) => action.id === named[0]) ? named[0]! : "ai";
  if (named.length > 1) return "ai";
  if (!/\b(?:doc|docs|document|documents)\b/.test(command)) return null;
  return attachable.length === 1 ? attachable[0]!.id : "ai";
}

const yes = /^(?:yes|yep|yeah|y|correct|right|confirm|agreed|sounds good|do that)$/;
const no = /^(?:no|nope|n|nah)$/;
const menu = /^(?:help|options|menu|\?|what can (?:you|i) do(?: here)?|what are (?:my|the) options|show (?:me )?(?:the |my )?options|what else could i do(?: here)?)$/;

function first(ids: string[], actions: QuickAction[]) {
  return ids.find((id) => actions.some((action) => action.id === id)) ?? null;
}

/** The action a plain command asks for, the menu, or null to ask the AI. */
export function matchCommand(text: string, card: DecisionCard, actions: QuickAction[]): CommandMatch | null {
  const raw = normalize(text).replace(/[?.!]+$/, "").trim();
  if (!raw) return null;
  if (menu.test(raw)) return { kind: "menu" };
  const hasPrimary = actions.some((action) => action.id === "primary");
  if (yes.test(raw) && hasPrimary) return { kind: "action", actionId: "primary", reason: "" };
  if (no.test(raw) && actions.some((action) => action.id === "secondary-0")) return { kind: "action", actionId: "secondary-0", reason: "" };

  const command = raw.replace(politeness, "");
  // A question is the AI's job, unless it is a polite request ("can you write a PRD?").
  const polite = command !== raw && /^(?:can|could|would|will) you\b/.test(raw);
  if (!polite && questionStart.test(command) && !/^do (?:it|this|that)\b/.test(command) && !/^(?:show me|tell me)\b.*\b(?:options|what you can do)\b/.test(command)) return null;
  if (strongNegation.test(command)) return null;
  if (asksForJiraFile(raw)) return { kind: "reply", text: `${jiraFileReply} Ask me to add the document to the Jira issue and I’ll put it there as a comment.` };
  const attach = attachMatch(command, actions);
  if (attach === "ai") return null;
  if (attach) return { kind: "action", actionId: attach, reason: "" };
  const hits = rules.filter((rule) => rule.test.test(command));
  // Two documents at once is the AI's job, so it can say which one comes first.
  const docs = docRules.filter((rule) => rule.test.test(command));
  if (docs.length > 1) return null;
  // "Decline or maybe not now" is two different answers: let the AI ask which one.
  const decisions = new Set(hits.flatMap((rule) => rule.ids(card)).filter((id) => id === "decline" || id === "defer"));
  if (decisions.size > 1) return null;
  for (const rule of hits) {
    if (!rule.allowNegation && negation.test(command)) return null;
    const actionId = first(rule.ids(card), actions);
    if (actionId) return { kind: "action", actionId, reason: reasonFrom(text) };
    // The rule fits but nothing on this question does it: let the AI explain what can be done instead.
    return null;
  }
  return null;
}

/** An action's label as something to do: "Yes, add demand to KAN-6" → "Add demand to KAN-6". */
export function actionPhrase(label: string) {
  const plain = label.replace(/^(?:yes|no),\s*/i, "");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** Chat text as lines, with Markdown bullets shown as bullets. */
export function chatLines(content: string) {
  return content.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => line.replace(/^[-*]\s+/, "• "));
}

const stopWords = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is", "it", "this", "that", "same", "as", "problem", "one", "combine", "merge", "into", "duplicate", "please", "them", "they", "are"]);
const words = (text: string) => new Set(normalize(text).replace(/[^a-z0-9 ]/g, " ").split(" ").filter((word) => word.length > 2 && !stopWords.has(word)));

/** The problem a "combine with …" message names, when its words clearly point at one title. */
export function guessProblem(text: string, problems: Array<{ id: string; title: string }>): string | null {
  const asked = words(text);
  if (asked.size === 0) return null;
  const scored = problems.map((problem) => {
    const title = words(problem.title);
    const shared = [...title].filter((word) => asked.has(word) || [...asked].some((value) => value.length > 4 && (value.startsWith(word) || word.startsWith(value)))).length;
    return { id: problem.id, shared };
  }).sort((left, right) => right.shared - left.shared);
  const [best, next] = scored;
  return best && best.shared >= 1 && (!next || best.shared > next.shared) ? best.id : null;
}

import { createHash } from "node:crypto";
import { chat } from "@forge/llm";
import { kvs } from "@forge/kvs";
import { samplingFor } from "./llm-options";

// The Decision Inbox agent, on Forge LLMs (Claude hosted by Atlassian). It does two things, both only
// from the evidence the page sends and only with the actions the page lists:
//   - picks the two Quick decision buttons for a card, in plain words;
//   - answers questions in the card's chat, and can propose one of the listed actions to take.
// It never runs an action itself: the person clicks to confirm.

const model = process.env.HM_LLM_MODEL?.trim() || "claude-sonnet-5-5";

import { type AgentContext, type ChatTurn, clip, readChoices, readReply } from "./inbox-agent-rules";

export { boundContext, type AgentContext, type ChatTurn } from "./inbox-agent-rules";

const pickTool = {
  type: "function" as const,
  function: {
    name: "quick_decisions",
    description: "The two actions to offer as one-click buttons for this question.",
    parameters: {
      type: "object",
      properties: {
        choices: {
          type: "array", minItems: 2, maxItems: 2,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "An action id from the list. Never invent one." },
              label: { type: "string", description: "Button text, at most 32 characters, plain words a product manager understands. Name the Jira key or problem when it helps." },
            },
            required: ["id", "label"],
          },
        },
      },
      required: ["choices"],
    },
  },
};

const pickInstructions = `You help a product manager answer one question in a Jira app called Happy Morse.
Pick the two actions from the list that best answer the question, as two clear, opposite choices.
Put the action the evidence supports first. Use only action ids from the list.
Write short button labels in plain language: no jargon like "resolve", "context item" or "evidence push".
If you cannot use the tool, answer with only a JSON object: {"choices": [{"id": "...", "label": "..."}, {"id": "...", "label": "..."}]}.`;

export async function pickQuickDecisions(context: AgentContext): Promise<{ choices: unknown; cached: boolean }> {
  const key = `quick:${createHash("sha256").update(`${context.card.id}|${context.card.fingerprint}|${context.actions.map((action) => action.id).join(",")}`).digest("hex").slice(0, 40)}`;
  const cached = await kvs.get<{ choices: unknown }>(key);
  if (cached) return { choices: cached.choices, cached: true };
  const response = await chat({
    model, ...samplingFor(model, 0), max_completion_tokens: 300,
    tools: [pickTool], tool_choice: { type: "function", function: { name: pickTool.function.name } },
    messages: [
      { role: "system", content: pickInstructions },
      { role: "user", content: JSON.stringify({ card: context.card, problem: context.problem ? { ...context.problem, reports: context.problem.reports.slice(0, 8) } : null, actions: context.actions }) },
    ],
  });
  const choices = readChoices(response.choices[0]?.message);
  if (Array.isArray(choices)) await kvs.set(key, { choices });
  return { choices, cached: false };
}

const replyTool = {
  type: "function" as const,
  function: {
    name: "reply",
    description: "Your answer to the product manager, and optionally one action to offer.",
    parameters: {
      type: "object",
      properties: {
        answer: { type: "string", description: "The answer, in short plain sentences. Cite companies and dates from the reports." },
        actionId: { type: ["string", "null"], description: "Set only when the person asks to do something and an action in the list does it. Otherwise null." },
      },
      required: ["answer", "actionId"],
    },
  },
};

const chatInstructions = `You are Happy Morse, inside Jira, helping a product manager with one question from their Decision Inbox.
Answer only from the card, the problem and the customer reports you are given. If they don't say, say you don't know.
Be brief and concrete: name companies, counts, ARR and dates. Never invent reports, customers or numbers.
When the person asks you to do something, offer exactly one action from the list by setting actionId, and say in the answer what it will do.
They confirm it with a button; you never claim an action is done. If no action in the list does what they ask, say so and say what the closest one is.
When they ask for a document (PRD, problem brief, user stories, acceptance criteria, bug report), offer the matching action. If the problem isn't committed yet, that action commits it first, so say so in one short sentence.
"Add it to the Jira board" means the "Create Jira work" action, or "Work on it now" first if that is the one listed.
If no listed action can do what they ask, say so in one sentence and what they can do instead. Don't describe or list the other actions unless asked.
Put each list item on its own line.
Answer in plain text only. Never show ids, JSON, model names or other technical details.
If you cannot use the reply tool, answer with only a JSON object: {"answer": "...", "actionId": "..." or null}.`;

export async function inboxChat(context: AgentContext, history: ChatTurn[], message: string) {
  const turns = history.slice(-10).map((turn) => ({ role: turn.role, content: clip(turn.content, 2_000) }));
  const response = await chat({
    model, ...samplingFor(model, 0.2), max_completion_tokens: 700,
    tools: [replyTool], tool_choice: { type: "function", function: { name: replyTool.function.name } },
    messages: [
      { role: "system", content: chatInstructions },
      { role: "user", content: `Context (JSON):\n${JSON.stringify(context)}` },
      { role: "assistant", content: "Understood. I'll answer from this context and only offer actions from the list." },
      ...turns,
      { role: "user", content: clip(message, 2_000) },
    ],
  });
  return readReply(response.choices[0]?.message, context.actions.map((action) => action.id));
}

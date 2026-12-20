import { chat } from "@forge/llm";
import { samplingFor } from "./llm-options";

// The Decision Inbox agent, on Forge LLMs (Claude hosted by Atlassian). It answers questions in Ask Happy
// Morse from the evidence the page sends, and can propose one of the actions the page lists. It never runs
// an action itself: the person confirms. Plain commands never reach it: the page matches those itself
// (frontend/app/commands.ts), so deciding keeps working when the model is slow or unavailable.

const model = process.env.HM_LLM_MODEL?.trim() || "claude-sonnet-5-5";

import { type AgentContext, type ChatTurn, clip, readReply } from "./inbox-agent-rules";

export { boundContext, type AgentContext, type ChatTurn } from "./inbox-agent-rules";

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
        targetProblemId: { type: ["string", "null"], description: "With the combine action only: the id from otherProblems that the person means. Null if unclear." },
      },
      required: ["answer", "actionId", "targetProblemId"],
    },
  },
};

const chatInstructions = `You are Happy Morse, inside Jira, helping a product manager with one question from their Decision Inbox.
This chat is the only way they decide: there are no other buttons on the page.
Answer only from the card, the problem and the customer reports you are given. If they don't say, say you don't know.
Be brief and concrete: name companies, counts, ARR and dates. Never invent reports, customers or numbers.
When the person asks you to do something, offer exactly one action from the list by setting actionId, and say in one sentence what it will change. Don't add "Nothing is sent outside Happy Morse" or other boilerplate, and don't repeat the evidence they already agreed with.
They confirm it with a button; you never claim an action is done. If no action in the list does what they ask, say so and say what the closest one is.
When they ask for a document, offer the matching action. Product: PRD, problem brief, user stories, acceptance criteria, bug report. Business: business case. Customer success: customer update (one email per company). Support: support article. Marketing: release notes. Sales: sales talk track.
If that action's description says it commits the problem first, say so in one short sentence.
When they say this problem is the same as another one, offer the combine action and set targetProblemId to the matching problem from otherProblems; if more than one could fit, leave it null and say they can pick it.
"Add it to the Jira board" means the "Create Jira work" action, or "Work on it now" first if that is the one listed.
If no listed action can do what they ask, say so in one sentence and what they can do instead. Don't describe or list the other actions unless asked.
Put each list item on its own line.
Answer in plain text only. Never show ids, JSON, model names or other technical details.
If you cannot use the reply tool, answer with only a JSON object: {"answer": "...", "actionId": "..." or null, "targetProblemId": "..." or null}.`;

// One retry when the model call fails fast, staying well inside the resolver's time limit.
const retryWithinMs = 8_000;

export async function inboxChat(context: AgentContext, history: ChatTurn[], message: string) {
  const turns = history.slice(-10).map((turn) => ({ role: turn.role, content: clip(turn.content, 2_000) }));
  const ask = () => chat({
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
  const started = Date.now();
  let response: Awaited<ReturnType<typeof ask>>;
  try { response = await ask(); }
  catch (error) {
    if (Date.now() - started > retryWithinMs) throw error;
    response = await ask();
  }
  return readReply(response.choices[0]?.message, context.actions.map((action) => action.id), context.otherProblems.map((item) => item.id));
}

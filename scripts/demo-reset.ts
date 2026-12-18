// Prepares or resets the template workspace that "Load sample data" in the Jira app copies from.
//
//   bun --env-file=.env scripts/demo-reset.ts --setup   # once: prints IDs for a new template workspace
//   bun --env-file=.env scripts/demo-reset.ts           # clears the template and loads the backlog and feedback in demo-data/
//
// Needs DATABASE_URL, DEMO_USER_ID and DEMO_ORGANIZATION_ID (printed by --setup), and INNGEST_EVENT_KEY so
// the reloaded feedback is analyzed. Point FORGE_DEMO_TEMPLATE_ORGANIZATION_ID at the same workspace.
// Only that workspace is touched: every delete is filtered by its organization ID.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { closeDatabase, withTenantDatabase } from "@happymorse/database";
import { clearWorkspaceData } from "@happymorse/database/workspace-reset";
import { feedbackInputSchema, importFeedback, importProductContext, productContextInputSchema, type FeedbackInput, type ProductContextInput } from "@happymorse/product-intelligence";
import { enqueueFeedbackIntelligence, enqueueProductContext, enqueueWorkspaceClustering } from "@happymorse/workflows";

const DEMO_FEEDBACK = process.env.DEMO_FEEDBACK_CSV ?? new URL("../demo-data/field-service-feedback.csv", import.meta.url).pathname;
// The demo company's product backlog, standing in for Jira issues until the Jira app creates them.
const DEMO_BACKLOG = process.env.DEMO_BACKLOG_CSV ?? new URL("../demo-data/field-service-backlog.csv", import.meta.url).pathname;

// A workspace is just an ID: nothing has to exist before the reset fills it.
function setup() {
  console.log(`DEMO_USER_ID=demo-template`);
  console.log(`DEMO_ORGANIZATION_ID=demo-${randomUUID()}`);
  console.log("Add both to your environment, then run this script again without --setup.");
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header!.map((name, index) => [name, values[index] ?? ""])));
}

async function reset() {
  const userId = process.env.DEMO_USER_ID;
  const organizationId = process.env.DEMO_ORGANIZATION_ID;
  if (!userId || !organizationId) throw new Error("Set DEMO_USER_ID and DEMO_ORGANIZATION_ID (run with --setup first).");

  await clearWorkspaceData(organizationId);

  // The backlog goes in first, so arriving feedback can be matched to existing work.
  const backlog: ProductContextInput[] = parseCsv(readFileSync(DEMO_BACKLOG, "utf8")).map((row) => productContextInputSchema.parse(row));
  const backlogActor = { organizationId, userId, name: "Demo Judge" };
  const backlogResults = await withTenantDatabase(organizationId, () => importProductContext(backlog, backlogActor));
  await enqueueProductContext(backlogResults
    .filter((result) => result.status !== "failed" && ("shouldIndex" in result ? result.shouldIndex !== false : true) && (result.itemId || result.areaId))
    .map((result) => ({ itemId: result.itemId ?? undefined, areaId: result.itemId ? undefined : result.areaId ?? undefined, organizationId })));

  const inputs: FeedbackInput[] = parseCsv(readFileSync(DEMO_FEEDBACK, "utf8")).map((row) => feedbackInputSchema.parse(row));
  const actor = { organizationId, userId, name: "Demo Judge" };
  const results = await withTenantDatabase(organizationId, () => importFeedback(inputs, actor));
  const stored = results.filter((result) => !result.rejected && result.shouldEnqueue !== false);
  await enqueueFeedbackIntelligence(stored.map((result) => ({ workflowId: result.workflowId, feedbackId: result.feedbackId, organizationId })));
  await enqueueWorkspaceClustering(organizationId);
  console.log(`Demo workspace reset: ${backlogResults.filter((result) => result.status !== "failed").length} of ${backlog.length} backlog items and ${stored.length} of ${inputs.length} feedback reports queued for analysis.`);
}

try {
  if (process.argv.includes("--setup")) setup();
  else await reset();
} finally {
  await closeDatabase();
}

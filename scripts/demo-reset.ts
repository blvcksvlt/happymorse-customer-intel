// Prepares or resets the shared "Try the demo" workspace with synthetic data.
//
//   bun --env-file=.env scripts/demo-reset.ts --setup   # once: creates the Clerk demo user and workspace, prints their IDs
//   bun --env-file=.env scripts/demo-reset.ts           # nightly: wipes the demo workspace and reloads the backlog and feedback in demo-data/
//
// Needs DATABASE_URL and CLERK_SECRET_KEY. The reset also needs DEMO_USER_ID and DEMO_ORGANIZATION_ID
// (printed by --setup) and INNGEST_EVENT_KEY so the reloaded feedback is analyzed. Only the demo
// workspace is touched: every delete is filtered by its organization ID.
import { readFileSync } from "node:fs";
import { createClerkClient } from "@clerk/backend";
import { sql } from "drizzle-orm";
import { closeDatabase, getDatabase, schema, withAdminDatabase, withTenantDatabase } from "@happymorse/database";
import { saveOnboardingProfile } from "@happymorse/database/onboarding";
import { feedbackInputSchema, importFeedback, importProductContext, productContextInputSchema, type FeedbackInput, type ProductContextInput } from "@happymorse/product-intelligence";
import { enqueueFeedbackIntelligence, enqueueProductContext, enqueueWorkspaceClustering } from "@happymorse/workflows";

const DEMO_EMAIL = process.env.DEMO_EMAIL ?? "demo@example.com";
const DEMO_FEEDBACK = process.env.DEMO_FEEDBACK_CSV ?? new URL("../demo-data/field-service-feedback.csv", import.meta.url).pathname;
// The demo company's product backlog, standing in for Linear or Jira so no integration is needed.
const DEMO_BACKLOG = process.env.DEMO_BACKLOG_CSV ?? new URL("../demo-data/field-service-backlog.csv", import.meta.url).pathname;

const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });

async function setup() {
  const existing = await clerk.users.getUserList({ emailAddress: [DEMO_EMAIL] });
  const user = existing.data[0] ?? await clerk.users.createUser({
    emailAddress: [DEMO_EMAIL], firstName: "Demo", lastName: "Judge", skipPasswordRequirement: true,
  });
  const memberships = await clerk.users.getOrganizationMembershipList({ userId: user.id });
  const organization = memberships.data[0]?.organization
    ?? await clerk.organizations.createOrganization({ name: "Wrenfield (demo)", createdBy: user.id });
  console.log(`DEMO_USER_ID=${user.id}`);
  console.log(`DEMO_ORGANIZATION_ID=${organization.id}`);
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

// Integrations you connected to the demo workspace stay connected across resets.
const KEPT_TABLES = ["integration_connections", "integration_sync_runs"];

// Deletes every row of the demo workspace. Tables are retried in passes, so rows that other rows
// still reference are removed once those are gone, without hard-coding the foreign-key order.
async function wipe(organizationId: string) {
  await withAdminDatabase(async () => {
    const db = getDatabase();
    const tables = (await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'organization_id'
        and table_name not in ('app_users', 'security_audit_events', ${sql.join(KEPT_TABLES.map((name) => sql`${name}`), sql`, `)})
    `)).rows.map((row) => row.table_name);
    let remaining = tables;
    for (let pass = 0; pass < 10 && remaining.length > 0; pass += 1) {
      const failed: string[] = [];
      for (const table of remaining) {
        await db.execute(sql`savepoint demo_wipe`);
        try {
          await db.execute(sql`delete from ${sql.identifier(table)} where organization_id = ${organizationId}`);
          await db.execute(sql`release savepoint demo_wipe`);
        } catch {
          await db.execute(sql`rollback to savepoint demo_wipe`);
          failed.push(table);
        }
      }
      remaining = failed;
    }
    if (remaining.length > 0) throw new Error(`Could not clear: ${remaining.join(", ")}`);
  });
}

async function reset() {
  const userId = process.env.DEMO_USER_ID;
  const organizationId = process.env.DEMO_ORGANIZATION_ID;
  if (!userId || !organizationId) throw new Error("Set DEMO_USER_ID and DEMO_ORGANIZATION_ID (run with --setup first).");

  await wipe(organizationId);
  // The demo user skips the invite gate and onboarding.
  await withAdminDatabase(async () => {
    const now = new Date();
    await getDatabase().insert(schema.appUsers).values({ clerkUserId: userId, primaryEmail: DEMO_EMAIL, firstName: "Demo", lastName: "Judge", signedUpAt: now, accessGrantedAt: now })
      .onConflictDoUpdate({ target: schema.appUsers.clerkUserId, set: { accessGrantedAt: now, status: "active", deletedAt: null } });
  });
  await saveOnboardingProfile({
    organizationId, userId, role: "Product manager", goals: ["Prioritize customer problems"], feedbackSources: ["CSV import"],
    companySize: "51-200", productType: "B2B SaaS", startingAction: "import-feedback",
  });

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
  if (process.argv.includes("--setup")) await setup();
  else await reset();
} finally {
  await closeDatabase();
}

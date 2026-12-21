import { sql } from "drizzle-orm";
import { getDatabase, withAdminDatabase } from "./client";

// Kept when a workspace is cleared: who may sign in, the audit trail, finished onboarding, the
// integration records, and the Jira site that owns the workspace, so clearing a workspace never removes
// who may use it.
const keptTables = [
  "app_users",
  "atlassian_sites",
  "security_audit_events",
  "onboarding_profiles",
  "integration_connections",
  "integration_sync_runs",
];

/**
 * Deletes every product row of one workspace: feedback, customer problems, decisions, documents,
 * backlog, challenges and AI runs. Tables are retried in passes, so rows that other rows still
 * reference are removed once those are gone, without hard-coding the foreign-key order. Every delete
 * is filtered by the workspace's organization ID; no other workspace is touched.
 */
export async function clearWorkspaceData(organizationId: string) {
  if (!organizationId) throw new Error("An organization is required to clear a workspace");
  return withAdminDatabase(async () => {
    const db = getDatabase();
    const tables = (await db.execute<{ table_name: string }>(sql`
      select distinct table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'organization_id'
        and table_name not in (${sql.join(keptTables.map((name) => sql`${name}`), sql`, `)})
    `)).rows.map((row) => row.table_name);
    let remaining = tables;
    for (let pass = 0; pass < 10 && remaining.length > 0; pass += 1) {
      const failed: string[] = [];
      for (const table of remaining) {
        await db.execute(sql`savepoint workspace_clear`);
        try {
          await db.execute(sql`delete from ${sql.identifier(table)} where organization_id = ${organizationId}`);
          await db.execute(sql`release savepoint workspace_clear`);
        } catch {
          await db.execute(sql`rollback to savepoint workspace_clear`);
          failed.push(table);
        }
      }
      remaining = failed;
    }
    if (remaining.length > 0) throw new Error(`Could not clear: ${remaining.join(", ")}`);
    return { clearedTables: tables.length };
  });
}

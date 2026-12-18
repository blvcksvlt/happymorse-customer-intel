import { sql } from "drizzle-orm";
import { getDatabase, withAdminDatabase } from "./client";

// Not copied: sign-in and audit records, onboarding, connected integrations and their sync state,
// and the AI run log (copied rows keep their run IDs, which simply point at the template's runs).
const skippedTables = new Set([
  "app_users",
  "security_audit_events",
  "onboarding_profiles",
  "integration_connections",
  "integration_sync_runs",
  "integration_oauth_states",
  "die_runs",
  "atlassian_sites",
]);

type Column = { table_name: string; column_name: string; udt_name: string };

/**
 * Copies every product row of one workspace into another, empty workspace: backlog, feedback, its
 * analysis and embeddings, customer problems, decisions, documents and challenges. Every UUID that
 * names a copied row is replaced with a fresh one, so foreign keys between copied rows stay intact
 * and the two workspaces share nothing. No AI runs, so a fully processed workspace is ready at once.
 *
 * Used to give each Jira site that installs the Forge app its own copy of the processed demo
 * workspace. Tables are inserted in passes, like clearWorkspaceData, so the foreign-key order does
 * not need to be hard-coded.
 */
export async function cloneWorkspaceData(sourceOrganizationId: string, targetOrganizationId: string) {
  if (!sourceOrganizationId || !targetOrganizationId) throw new Error("Both workspaces are required to copy data");
  if (sourceOrganizationId === targetOrganizationId) throw new Error("A workspace cannot be copied into itself");
  return withAdminDatabase(async () => {
    const db = getDatabase();
    const columns = (await db.execute<Column>(sql`
      select c.table_name, c.column_name, c.udt_name
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.is_generated = 'NEVER'
        and c.table_name in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'organization_id')
      order by c.table_name, c.ordinal_position
    `)).rows.filter((column) => !skippedTables.has(column.table_name));
    const tables = new Map<string, Column[]>();
    for (const column of columns) tables.set(column.table_name, [...(tables.get(column.table_name) ?? []), column]);

    const [existing] = (await db.execute<{ count: number }>(sql`
      select count(*)::int as count from feedback where organization_id = ${targetOrganizationId}
    `)).rows;
    if ((existing?.count ?? 0) > 0) throw new Error("The target workspace already has feedback; clear it before copying");

    await db.execute(sql`create temporary table if not exists workspace_clone_ids (old_id uuid primary key, new_id uuid not null) on commit drop`);
    await db.execute(sql`truncate workspace_clone_ids`);
    for (const [table, tableColumns] of tables) {
      if (!tableColumns.some((column) => column.column_name === "id" && column.udt_name === "uuid")) continue;
      await db.execute(sql`
        insert into workspace_clone_ids (old_id, new_id)
        select id, gen_random_uuid() from ${sql.identifier(table)} where organization_id = ${sourceOrganizationId}
        on conflict do nothing
      `);
    }

    const copied: Record<string, number> = {};
    let remaining = [...tables.keys()];
    let lastError: unknown = null;
    for (let pass = 0; pass < 12 && remaining.length > 0; pass += 1) {
      const failed: string[] = [];
      for (const table of remaining) {
        const tableColumns = tables.get(table)!;
        const values = tableColumns.map((column) => {
          const name = sql.identifier(column.column_name);
          if (column.column_name === "organization_id") return sql`${targetOrganizationId}`;
          if (column.udt_name === "uuid") return sql`coalesce((select m.new_id from workspace_clone_ids m where m.old_id = source.${name}), source.${name})`;
          return sql`source.${name}`;
        });
        await db.execute(sql`savepoint workspace_clone`);
        try {
          const result = await db.execute(sql`
            insert into ${sql.identifier(table)} (${sql.join(tableColumns.map((column) => sql.identifier(column.column_name)), sql`, `)})
            select ${sql.join(values, sql`, `)} from ${sql.identifier(table)} source where source.organization_id = ${sourceOrganizationId}
          `);
          await db.execute(sql`release savepoint workspace_clone`);
          copied[table] = result.rowCount ?? 0;
        } catch (error) {
          await db.execute(sql`rollback to savepoint workspace_clone`);
          lastError = error;
          failed.push(table);
        }
      }
      if (failed.length === remaining.length) break;
      remaining = failed;
    }
    if (remaining.length > 0) {
      const reason = lastError instanceof Error ? `: ${lastError.message}` : "";
      throw new Error(`Could not copy ${remaining.join(", ")}${reason}`);
    }
    return { copied };
  });
}

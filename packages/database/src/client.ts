import { getDatabaseEnv, securePostgresConnectionString } from "@happymorse/config";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Database = NodePgDatabase<typeof schema>;
type DatabaseContext = { database: Database; organizationId: string | null; administrator: boolean };

const databaseContext = new AsyncLocalStorage<DatabaseContext>();

const databaseGlobal = globalThis as typeof globalThis & {
  happymorsePool?: Pool;
  happymorseDatabase?: Database;
};

export function getPostgresPool(): Pool {
  if (!databaseGlobal.happymorsePool) {
    const env = getDatabaseEnv();
    databaseGlobal.happymorsePool = new Pool({
      connectionString: securePostgresConnectionString(env.DATABASE_URL),
      max: env.DATABASE_POOL_MAX,
      // A request waiting for a free connection fails instead of hanging for ever, and Postgres
      // reclaims a connection whose transaction was abandoned without committing.
      connectionTimeoutMillis: 15_000,
      idle_in_transaction_session_timeout: 10 * 60_000,
      ...(env.DATABASE_APPLICATION_ROLE ? { options: `-c role=${env.DATABASE_APPLICATION_ROLE}` } : {}),
    });
  }
  return databaseGlobal.happymorsePool;
}

export function getDatabase(): Database {
  const contextual = databaseContext.getStore();
  if (contextual) return contextual.database;
  if (!databaseGlobal.happymorseDatabase) {
    databaseGlobal.happymorseDatabase = drizzle({
      client: getPostgresPool(),
      schema,
      casing: "snake_case",
    });
  }
  return databaseGlobal.happymorseDatabase;
}

async function withDatabaseContext<T>(organizationId: string | null, administrator: boolean, operation: () => Promise<T>): Promise<T> {
  const active = databaseContext.getStore();
  if (active) {
    if (active.administrator || (!administrator && active.organizationId === organizationId)) return operation();
    throw new Error("Database security context cannot be changed inside an active transaction");
  }
  const database = getDatabase();
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('app.is_admin', ${administrator ? "true" : "false"}, true)`);
    await transaction.execute(sql`select set_config('app.organization_id', ${organizationId ?? ""}, true)`);
    return databaseContext.run({ database: transaction as unknown as Database, organizationId, administrator }, operation);
  });
}

export function withTenantDatabase<T>(organizationId: string, operation: () => Promise<T>): Promise<T> {
  if (!organizationId) throw new Error("An organization is required for tenant database access");
  return withDatabaseContext(organizationId, false, operation);
}

export function withAdminDatabase<T>(operation: () => Promise<T>): Promise<T> {
  return withDatabaseContext(null, true, operation);
}

export async function closeDatabase(): Promise<void> {
  if (databaseGlobal.happymorsePool) {
    await databaseGlobal.happymorsePool.end();
    databaseGlobal.happymorsePool = undefined;
    databaseGlobal.happymorseDatabase = undefined;
  }
}

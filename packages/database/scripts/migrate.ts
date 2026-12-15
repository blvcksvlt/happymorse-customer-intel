import { getDatabaseEnv, securePostgresConnectionString } from "@happymorse/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

// Applies the migrations in ./drizzle the same way `drizzle-kit migrate` does (same journal and
// drizzle.__drizzle_migrations table), but needs only drizzle-orm and pg, so the production image
// can ship it as one bundled file instead of the whole workspace.
const migrationsFolder = process.env.MIGRATIONS_FOLDER ?? fileURLToPath(new URL("../drizzle", import.meta.url));
const pool = new Pool({ connectionString: securePostgresConnectionString(getDatabaseEnv().DATABASE_URL), max: 1 });

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder });
  console.log(`Migrations from ${migrationsFolder} are applied.`);
} finally {
  await pool.end();
}

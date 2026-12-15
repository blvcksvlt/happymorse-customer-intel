import { getDatabaseEnv, securePostgresConnectionString } from "@happymorse/config";
import { defineConfig } from "drizzle-kit";

const env = getDatabaseEnv();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url: securePostgresConnectionString(env.DATABASE_URL),
  },
  strict: true,
  verbose: true,
});

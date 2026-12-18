import { z } from "zod";

const required = z.string().trim().min(1);
const optional = z.string().trim().min(1).optional();

export const databaseEnvSchema = z.object({
  DATABASE_URL: required,
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  DATABASE_APPLICATION_ROLE: z.string().trim().regex(/^[a-z_][a-z0-9_]*$/, "Use a PostgreSQL role name").optional(),
});

export const inngestEnvSchema = z.object({
  INNGEST_EVENT_KEY: optional,
  INNGEST_SIGNING_KEY: optional,
  INNGEST_DEV: z.enum(["0", "1"]).optional(),
});

export const aiEnvSchema = z.object({
  AI_EMBEDDING_MODEL: optional,
});

export const securityEnvSchema = z.object({
  PROVIDER_CREDENTIALS_ENCRYPTION_KEY: required.min(32),
});

export const dieOwnerEnvSchema = z.object({
  DIE_OWNER_USERNAME: required,
  DIE_OWNER_PASSWORD_HASH: required.regex(/^scrypt:[^:]+:[^:]+$/, "Use the generated scrypt password hash"),
  DIE_OWNER_TOTP_SECRET: required.regex(/^[A-Z2-7]{16,128}$/, "Use an uppercase base32 TOTP secret"),
  DIE_OWNER_SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
});

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url(),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type InngestEnv = z.infer<typeof inngestEnvSchema>;
export type AiEnv = z.infer<typeof aiEnvSchema>;
export type SecurityEnv = z.infer<typeof securityEnvSchema>;
export type DieOwnerEnv = z.infer<typeof dieOwnerEnvSchema>;
export type PublicEnv = z.infer<typeof publicEnvSchema>;

export const getDatabaseEnv = () => databaseEnvSchema.parse(process.env);
export function securePostgresConnectionString(connectionString: string) {
  const url = new URL(connectionString);
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase();
  const usesLibpqCompatibility = url.searchParams.get("uselibpqcompat")?.toLowerCase() === "true";
  if (!usesLibpqCompatibility && sslMode && ["prefer", "require", "verify-ca"].includes(sslMode)) {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}
export const getInngestEnv = () => inngestEnvSchema.parse(process.env);
export const getAiEnv = () => aiEnvSchema.parse(process.env);
export const getSecurityEnv = () => securityEnvSchema.parse(process.env);
export const getDieOwnerEnv = () => dieOwnerEnvSchema.parse(process.env);
export const getPublicEnv = () => publicEnvSchema.parse(process.env);

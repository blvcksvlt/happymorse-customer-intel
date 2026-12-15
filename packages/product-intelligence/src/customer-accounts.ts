import { schema } from "@happymorse/database";
import { sql } from "drizzle-orm";
import type { getDatabase } from "@happymorse/database";

type Executor = Pick<ReturnType<typeof getDatabase>, "insert">;

export type CustomerValueDetails = { arr: number | null; currency: string | null; segment: string | null };

export function normalizeAccountName(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

// Parses free-text values such as "Enterprise · $140k ARR" or "€12k MRR" into structured fields.
// Mirrors the backfill in migration 0014 so imported and historical data agree.
export function parseCustomerValue(value: string | null | undefined): CustomerValueDetails {
  const text = (value ?? "").replace(/,/g, "");
  const currency = /\$/.test(text) ? "USD" : /€/.test(text) ? "EUR" : /£/.test(text) ? "GBP" : null;
  const segment = /enterprise/i.test(text) ? "Enterprise"
    : /mid[- ]?market/i.test(text) ? "Mid-market"
      : /(^|[^a-z])smb([^a-z]|$)|small business/i.test(text) ? "SMB"
        : /startup/i.test(text) ? "Startup" : null;
  const match = /([0-9]+(?:\.[0-9]+)?)\s*([kKmM])?/.exec(text);
  let arr: number | null = null;
  if (match) {
    const looksMonetary = /(arr|mrr|\$|€|£)/i.test(text) || Boolean(match[2]);
    const amount = Number(match[1]);
    if (looksMonetary || amount >= 100) {
      const multiplier = match[2]?.toLowerCase() === "k" ? 1_000 : match[2]?.toLowerCase() === "m" ? 1_000_000 : 1;
      arr = amount * multiplier * (/mrr/i.test(text) ? 12 : 1);
    }
  }
  return { arr, currency, segment };
}

export function parseArrInput(value: string | null | undefined) {
  if (!value?.trim()) return null;
  return parseCustomerValue(/[a-z$€£]/i.test(value) ? value : `$${value}`).arr;
}

// Accounts are shared across feedback: the most recent known value wins, unknown values never erase data.
export async function upsertCustomerAccount(executor: Executor, input: {
  organizationId: string;
  name: string;
  arr?: number | null;
  currency?: string | null;
  segment?: string | null;
  plan?: string | null;
  source: string;
}) {
  const normalizedName = normalizeAccountName(input.name);
  if (!normalizedName) return null;
  const [account] = await executor.insert(schema.customerAccounts).values({
    organizationId: input.organizationId,
    name: input.name.trim(),
    normalizedName,
    arr: input.arr ?? null,
    currency: input.currency ?? null,
    segment: input.segment ?? null,
    plan: input.plan ?? null,
    source: input.source,
  }).onConflictDoUpdate({
    target: [schema.customerAccounts.organizationId, schema.customerAccounts.normalizedName],
    set: {
      arr: sql`coalesce(excluded.arr, ${schema.customerAccounts.arr})`,
      currency: sql`coalesce(excluded.currency, ${schema.customerAccounts.currency})`,
      segment: sql`coalesce(excluded.segment, ${schema.customerAccounts.segment})`,
      plan: sql`coalesce(excluded.plan, ${schema.customerAccounts.plan})`,
      updatedAt: new Date(),
    },
  }).returning({ id: schema.customerAccounts.id });
  return account?.id ?? null;
}

export function formatArr(value: number | null | undefined, currency?: string | null) {
  if (!value) return null;
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  if (value >= 1_000_000) return `${symbol}${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${symbol}${Math.round(value / 1_000)}k`;
  return `${symbol}${Math.round(value)}`;
}

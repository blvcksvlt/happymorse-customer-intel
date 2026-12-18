// Pure helpers for account names and ARR labels. They have no database or framework imports, so the
// Forge app (forge/src/shared) runs the same copy as the web app. See scripts/sync-forge-shared.ts.

export function normalizeAccountName(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function formatArr(value: number | null | undefined, currency?: string | null) {
  if (!value) return null;
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  if (value >= 1_000_000) return `${symbol}${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${symbol}${Math.round(value / 1_000)}k`;
  return `${symbol}${Math.round(value)}`;
}

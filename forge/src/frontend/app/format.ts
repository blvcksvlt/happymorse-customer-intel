// Formatting shared by the pages, matching the web app's wording.

export function formatMoney(value: number | null | undefined, currency?: string | null) {
  if (!value) return "";
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  return value >= 1_000_000 ? `${symbol}${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${symbol}${Math.round(value / 1_000)}k` : `${symbol}${Math.round(value)}`;
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function plainLabel(value: string) {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function plural(count: number, word: string, many?: string) {
  return `${count} ${count === 1 ? word : many ?? (word.endsWith("y") && !/[aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`)}`;
}

export function shorten(text: string, length = 220) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

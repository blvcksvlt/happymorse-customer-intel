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

/** "Today", "Yesterday", "8 days ago", or the date once it's more than a month old. */
export function formatAgo(value: string | null | undefined, now = Date.now()) {
  if (!value) return "";
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "";
  const days = Math.floor((now - time) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 31) return `${days} days ago`;
  return formatDate(value);
}

/** "Reconsider if Reconsider after 3 enterprise customers" → "After 3 enterprise customers". */
export function revisitText(condition: string | null | undefined) {
  const rest = (condition ?? "").replace(/^(\s*reconsider\s+(if|after|when)\s+)+/i, "").trim();
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "";
}

// A small CSV reader for feedback imports (quoted fields, commas and newlines).

/** Every non-empty row of the file, header included, as raw cells. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

export function parseCsv(text: string): Array<Record<string, string>> {
  const [header, ...body] = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (!header) return [];
  const names = header.map((name) => name.trim());
  return body.map((values) => Object.fromEntries(names.map((name, index) => [name, (values[index] ?? "").trim()])));
}

const feedbackColumns = ["feedbackText", "customerName", "company", "source", "date", "customerValue", "notes", "externalSourceId", "arr", "segment", "plan"];

/** Keeps the columns the import understands and drops empty optional values. */
export function feedbackRows(text: string) {
  return parseCsv(text).map((row) => Object.fromEntries(feedbackColumns.filter((column) => row[column]).map((column) => [column, row[column]!])));
}

// BROWSER-SAFE LEAF. The cells of a sheet as a pub hands it over, and as it takes one away. Pure.
//
// Cells copied from Excel or Google Sheets arrive separated by tabs. A CSV file
// from a till or a supplier uses commas or semicolons. Each of them wraps a cell
// in quotes when it holds the separator, a quote or a line end, and doubles a
// quote inside it.

const BYTE_ORDER_MARK = "\uFEFF";
/** A spreadsheet runs a cell that starts with one of these as a formula. */
const RUNS_AS_FORMULA = /^[=+\-@\t\r]/;

/** The separator of the first line with cells on it: a tab when it has one, else the more frequent of comma and semicolon. */
function separatorOf(text: string): string {
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  let started = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\n" && started) break;
    else if (char === "\t") return "\t";
    else if (char === ",") commas += 1;
    else if (char === ";") semicolons += 1;
    started ||= char !== "\n";
  }
  return semicolons > commas ? ";" : ",";
}

/**
 * Every row of pasted cells or of a CSV file, each cell trimmed. A blank line
 * is a row with no cells, so a row keeps the number the pub sees in its sheet.
 */
export function readSheetText(text: string): string[][] {
  const source = text.replace(BYTE_ORDER_MARK, "").replace(/\r\n?/g, "\n");
  const separator = separatorOf(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  /** A quote opens a quoted cell only as its first character. Anywhere else it is a quote. */
  let fresh = true;
  const endCell = () => {
    // The mark `sheetCsv` puts in front of a cell so it does not run as a formula.
    row.push(cell.trim().replace(/^'(?=[=+\-@])/, ""));
    cell = "";
    fresh = true;
  };
  const endRow = () => {
    endCell();
    rows.push(row.some(Boolean) ? row : []);
    row = [];
  };
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[at + 1] === '"') { cell += '"'; at += 1; }
      else quoted = false;
    } else if (char === '"' && fresh && !cell.trim()) {
      quoted = true;
      fresh = false;
      cell = "";
    } else if (char === separator) endCell();
    else if (char === "\n") endRow();
    else cell += char;
  }
  endRow();
  while (rows.length > 0 && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}

function csvCell(value: string): string {
  const safe = RUNS_AS_FORMULA.test(value) ? `'${value}` : value;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A CSV file that Excel opens as typed: the byte-order mark keeps £ and accents, and no cell runs as a formula. */
export function sheetCsv(rows: readonly (readonly string[])[]): string {
  return `${BYTE_ORDER_MARK}${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

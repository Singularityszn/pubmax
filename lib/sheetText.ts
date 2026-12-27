// BROWSER-SAFE LEAF. The cells of a sheet as a pub hands it over, and as it takes one away. Pure.
//
// Cells copied from Excel or Google Sheets arrive separated by tabs. A CSV file
// from a till or a supplier uses commas or semicolons. Each of them wraps a cell
// in quotes when it holds the separator, a quote or a line end, and doubles a
// quote inside it.

const BYTE_ORDER_MARK = "\uFEFF";
/** A spreadsheet runs a cell that starts with one of these as a formula. */
const RUNS_AS_FORMULA = /^[=+\-@\t\r]/;

export const SHEET_SEPARATORS = ["\t", ",", ";"] as const;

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

/** One pass over the text. `plainQuoteAt` is a quote to read as a plain character. Answers where a quote opened and never closed, or -1. */
function readCells(source: string, separator: string, plainQuoteAt: number): { rows: string[][]; unclosedAt: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let openedAt = -1;
  /** True while the cell holds nothing but spaces. A quote opens a quoted cell only then. Anywhere else it is a quote. */
  let blank = true;
  const endCell = () => {
    // The mark `sheetCsv` puts in front of a cell so it does not run as a formula.
    row.push(cell.trim().replace(/^'(?=[=+\-@])/, ""));
    cell = "";
    blank = true;
  };
  const endRow = () => {
    endCell();
    rows.push(row.some(Boolean) ? row : []);
    row = [];
  };
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (openedAt !== -1) {
      if (char !== '"') cell += char;
      else if (source[at + 1] === '"') { cell += '"'; at += 1; }
      else openedAt = -1;
    } else if (char === '"' && blank && at !== plainQuoteAt) {
      openedAt = at;
      blank = false;
      cell = "";
    } else if (char === separator) endCell();
    else if (char === "\n") endRow();
    else {
      cell += char;
      blank &&= char === " ";
    }
  }
  endRow();
  return { rows, unclosedAt: openedAt };
}

/**
 * Every row of pasted cells or of a CSV file, each cell trimmed. A blank line
 * is a row with no cells, so a row keeps the number the pub sees in its sheet.
 * A quote that never closes is a plain character, so it cannot swallow the rows after it.
 */
export function readSheetText(text: string, separator?: string): string[][] {
  const source = text.replace(BYTE_ORDER_MARK, "").replace(/\r\n?/g, "\n");
  const by = separator ?? separatorOf(source);
  let read = readCells(source, by, -1);
  // Every quote after one that never closed is doubled, so the second pass closes each quote it opens.
  if (read.unclosedAt !== -1) read = readCells(source, by, read.unclosedAt);
  const { rows } = read;
  while (rows.length > 0 && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}

/**
 * A file's bytes as text. Excel saves "Unicode Text" as UTF-16 with a
 * byte-order mark, and "CSV" as Windows-1252 on Windows. Bytes that are not
 * UTF-8 are read as Windows-1252, which gives every byte a character.
 */
export function decodeSheetBytes(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function csvCell(value: string): string {
  const safe = RUNS_AS_FORMULA.test(value) ? `'${value}` : value;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A CSV file that Excel opens as typed: the byte-order mark keeps £ and accents, and no cell runs as a formula. */
export function sheetCsv(rows: readonly (readonly string[])[]): string {
  return `${BYTE_ORDER_MARK}${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

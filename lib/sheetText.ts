// BROWSER-SAFE LEAF. The cells of a sheet as a pub hands it over, and as it takes one away. Pure.
//
// Cells copied from Excel or Google Sheets arrive separated by tabs. A CSV file
// from a till or a supplier uses commas or semicolons. Each of them wraps a cell
// in quotes when it holds the separator, a quote or a line end, and doubles a
// quote inside it.

const BYTE_ORDER_MARK = "\uFEFF";
/**
 * A spreadsheet runs a cell that starts with one of these as a formula, so `sheetCsv` puts an apostrophe in front and
 * the reader takes one off. A cell that already starts with apostrophes before the sign gets one more, so it reads back as it was.
 */
const RUNS_AS_FORMULA = /^'*[=+\-@\t\r]/;
const FORMULA_MARK = /^'(?='*[=+\-@])/;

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

/**
 * Where the quoted cell that opens at `at` closes, or -1 when that quote is a plain character.
 * A CELL CLOSES ITS QUOTE AT THE END OF THE CELL. A quote that would close only at a quote in the middle of a cell
 * never opened one: `"Big" lager` keeps its quotes, and a stray quote cannot swallow the rows down to a later one.
 * The search stops at the first quote that is not doubled, so a sheet of quotes is still read in one pass.
 */
function closeOf(source: string, at: number, separator: string): number {
  for (let close = at + 1; close < source.length; close += 1) {
    if (source[close] !== '"') continue;
    if (source[close + 1] === '"') { close += 1; continue; }
    let after = close + 1;
    while (source[after] === " ") after += 1;
    return after >= source.length || source[after] === separator || source[after] === "\n" ? close : -1;
  }
  return -1;
}

export type SheetRow = {
  cells: string[];
  /** The line of the sheet the row starts on, counted from 1: the number the pub sees beside it. */
  row: number;
  /** How many lines of the sheet the row runs over. More than one when a cell in quotes holds a line end. */
  lines: number;
};

/**
 * Every row of pasted cells or of a CSV file that has a cell, each cell trimmed.
 * A quote opens a quoted cell only at the start of a cell. Anywhere else it is a quote.
 */
export function readSheetRows(text: string, separator?: string): SheetRow[] {
  const source = text.replace(BYTE_ORDER_MARK, "").replace(/\r\n?/g, "\n");
  const by = separator ?? separatorOf(source);
  const rows: SheetRow[] = [];
  let cells: string[] = [];
  let cell = "";
  /** True while the cell holds nothing but spaces. */
  let blank = true;
  let line = 1;
  let startedOn = 1;
  const endCell = () => {
    cells.push(cell.trim().replace(FORMULA_MARK, ""));
    cell = "";
    blank = true;
  };
  const endRow = () => {
    endCell();
    if (cells.some(Boolean)) rows.push({ cells, row: startedOn, lines: line - startedOn + 1 });
    cells = [];
  };
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    const close = char === '"' && blank ? closeOf(source, at, by) : -1;
    if (close !== -1) {
      cell = source.slice(at + 1, close).replace(/""/g, '"');
      for (let inside = at + 1; inside < close; inside += 1) if (source[inside] === "\n") line += 1;
      at = close;
    } else if (char === by) { endCell(); continue; }
    else if (char === "\n") {
      endRow();
      line += 1;
      startedOn = line;
      continue;
    } else cell += char;
    blank &&= char === " ";
  }
  endRow();
  return rows;
}

/**
 * UTF-16 with no byte-order mark: the tabs, commas, line ends and Latin letters of a sheet put a zero byte in their
 * pair, always on the same side. The other side holds one only for a rare character such as \u0100, so it has an eighth
 * as many at most. A picture or a workbook has zeros on both sides, so it is never read this way.
 */
function unmarkedUtf16(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  const pairs = Math.min(bytes.length, 2000) >> 1;
  if (pairs < 2 || bytes.length % 2 === 1) return null;
  let first = 0;
  let second = 0;
  for (let pair = 0; pair < pairs; pair += 1) {
    if (bytes[2 * pair] === 0) first += 1;
    if (bytes[2 * pair + 1] === 0) second += 1;
  }
  if (second * 4 >= pairs && first * 8 <= second) return "utf-16le";
  return first * 4 >= pairs && second * 8 <= first ? "utf-16be" : null;
}

function decoded(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * A file's bytes as text. Excel saves "Unicode Text" as UTF-16, with a
 * byte-order mark or without one, and "CSV" as Windows-1252 on Windows. Bytes that are not
 * UTF-8 are read as Windows-1252, which gives every byte a character.
 */
export function decodeSheetBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const utf16 = unmarkedUtf16(bytes);
  const wide = utf16 && decoded(bytes, utf16);
  // No sheet holds a NUL, so text that reads with one was not UTF-16.
  return (wide && !wide.includes("\0") ? wide : null) ?? decoded(bytes, "utf-8") ?? new TextDecoder("windows-1252").decode(bytes);
}

/** False when the text is a picture, a workbook or another file read as text: it holds bytes no sheet has. */
export function isSheetText(text: string): boolean {
  let controls = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) controls += 1;
  }
  return controls * 100 <= text.length;
}

function csvCell(value: string): string {
  const safe = RUNS_AS_FORMULA.test(value) ? `'${value}` : value;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A CSV file that Excel opens as typed: the byte-order mark keeps £ and accents, and no cell runs as a formula. */
export function sheetCsv(rows: readonly (readonly string[])[]): string {
  return `${BYTE_ORDER_MARK}${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

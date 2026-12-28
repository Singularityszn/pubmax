// BROWSER-SAFE LEAF. Starting values for the costs sheet screen, read from the
// sheet's headings.
//
// A SUGGESTION IS ONLY A STARTING VALUE ON THE SCREEN. The person sees it and
// can change it, and the request carries explicit answers. The server never
// imports this module: lib/costSheet.ts reads no heading.
//
// WHEN A HEADING DOES NOT SETTLE AN ANSWER, NOTHING IS CHOSEN. Two columns that
// could be the cost, a "Unit price" that may be one case or one bottle, and a
// bare "Price" that does not say whether VAT is in it are all left for the person.

import { COST_ROLES, COST_SHEET_SEPARATORS, COST_SHEET_SKIP_MAX, type CostRole, type CostSheetSeparator } from "@/lib/costSheet";
import type { CostSheetDraft } from "@/lib/costSheetFlow";
import { packFromWords } from "@/lib/packMaths";
import { readSheetRows, type SheetRow } from "@/lib/sheetText";

const HEADING_ROWS = 6;
const CODE = /\b(code|sku|ref|reference|no|number|id|plu|barcode|ean)\b/;
/** What a heading says a column holds. A column named for a code, a selling price or the VAT itself is none of them. */
const HEADINGS: Record<CostRole, (label: string) => boolean> = {
  product: (label) => /\b(product|item|description|name|drink|brand)\b/.test(label) && !CODE.test(label),
  pack: (label) => /\b(pack|size|format|uom)\b/.test(label) && !/\b(price|cost)\b/.test(label),
  cost: (label) => /\b(cost|price|net|nett|gross|amount|value|total|each)\b/.test(label) && !/\b(rrp|retail|sell|selling)\b/.test(label)
    && !/^(vat|tax)( amount| total| value)?$/.test(label),
  supplier: (label) => /\b(supplier|vendor|wholesaler|distributor|brewery)\b/.test(label),
  quantity: (label) => (/\b(qty|quantity|cases|packs)\b/.test(label) || /^(ordered|delivered)$/.test(label)) && !/\b(on hand|stock|soh)\b/.test(label),
  date: (label) => /\bdate\b|\btax point\b/.test(label),
};
const SAYS_PACK = /\b(case|pack|keg|cask|firkin|barrel|box|crate)\b/;
const SAYS_UNIT = /\b(bottle|can|single)\b/;
const SAYS_NO_VAT = /\b(ex|exc|excl|excluding|net|nett|without vat|before vat)\b/;
const SAYS_VAT = /\b(inc|incl|including|included|gross|with vat)\b/;

const labelOf = (cell: string) => cell.toLowerCase().replace(/[^a-z0-9+£]+/g, " ").trim();
const hasDigit = (row: SheetRow) => row.cells.some((cell) => /\d/.test(cell));

/** The separator that splits the first rows into the most cells. */
function separatorOf(text: string): CostSheetSeparator {
  const cellsWith = (separator: CostSheetSeparator) => readSheetRows(text.slice(0, 4000), separator).slice(0, HEADING_ROWS).reduce((sum, row) => sum + row.cells.length - 1, 0);
  return COST_SHEET_SEPARATORS.reduce((best, separator) => (cellsWith(separator) > cellsWith(best) ? separator : best));
}

/**
 * The answers the screen starts from. `vatPercent` is the pub's standard rate, shown in the box and used only when the
 * person says VAT is in the costs. `split` is the person's own answer to how the cells are split, when they gave one.
 */
export function suggestCostSheet(text: string, vatPercent: number, split?: CostSheetSeparator): CostSheetDraft {
  const separator = split ?? separatorOf(text);
  const rows = readSheetRows(text, separator);
  const top = rows.slice(0, HEADING_ROWS);
  const known = top.map((row) => row.cells.filter((cell) => COST_ROLES.some((role) => HEADINGS[role](labelOf(cell)))).length);
  const most = Math.max(0, ...known);
  // The headings are the row with the most known words. Any row under them with no figure in it is a second row of headings.
  let skip = most >= 2 ? known.indexOf(most) + 1 : 0;
  const from = Math.max(0, skip - 1);
  while (skip < Math.min(rows.length, COST_SHEET_SKIP_MAX) && !hasDigit(rows[skip]!)) skip += 1;
  const width = Math.max(0, ...rows.slice(0, skip + 20).map((row) => row.cells.length));
  const heads = rows.slice(from, skip).map((row) => Array.from({ length: width }, (_, column) => labelOf(row.cells[column] ?? "")));
  // A heading merged over several columns sits in the first of them: "Cost" over "Net" and "Gross" names both.
  const under = (at: number, column: number) => heads.slice(at + 1).some((row) => row[column]);
  const merged = heads.map((row, at) => row.map((label, column) => label || (under(at, column) ? row.slice(0, column).findLast(Boolean) ?? "" : "")));
  const labels = Array.from({ length: width }, (_, column) => merged.map((row) => row[column]).join(" ").trim());
  const roles: (CostRole | null)[] = labels.map(() => null);
  for (const role of COST_ROLES) {
    const columns = labels.flatMap((label, column) => (label && HEADINGS[role](label) && roles[column] === null ? [column] : []));
    if (columns.length === 1) roles[columns[0]!] = role;
  }
  const cost = labels[roles.indexOf("cost")] ?? "";
  const pack = roles.indexOf("pack");
  // When every pack is one keg or one bottle, a cost for the pack and a cost for the single one are the same figure.
  const packs = pack === -1 ? [] : rows.slice(skip).flatMap((row) => (row.cells[pack] ? [packFromWords(row.cells[pack]!)?.units ?? 0] : []));
  const allSingle = packs.length > 0 && packs.every((units) => units === 1);
  return {
    separator, skip, roles, supplier: "", date: "",
    costFor: SAYS_PACK.test(cost) !== SAYS_UNIT.test(cost) ? (SAYS_PACK.test(cost) ? "pack" : "unit") : allSingle ? "pack" : null,
    vat: SAYS_NO_VAT.test(cost) !== SAYS_VAT.test(cost) ? (SAYS_VAT.test(cost) ? "in" : "out") : null,
    vatPercent: String(vatPercent),
  };
}

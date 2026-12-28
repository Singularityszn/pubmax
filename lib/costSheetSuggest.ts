// BROWSER-SAFE LEAF. Starting values for the costs sheet screen, read from the
// sheet's headings.
//
// A SUGGESTION IS ONLY A STARTING VALUE ON THE SCREEN. The person sees it and
// can change it, and the request carries explicit answers. The server never
// imports this module: lib/costSheet.ts reads no heading.
//
// ONLY WHAT A COLUMN HOLDS IS SUGGESTED, because the person sees it above the
// column. When two columns could be the cost, none is chosen. WHAT THE COST IS
// FOR, WHETHER VAT IS IN IT AND WHAT A COMMA IS NEVER START ANSWERED: no heading
// says them for sure, and "Price inc delivery" is not "Price inc VAT".

import { COST_COLUMN_MAX, unitsInPack, COST_ROLES, COST_SHEET_SEPARATORS, COST_SHEET_SKIP_MAX, type CostRole, type CostSheetSeparator } from "@/lib/costSheet";
import type { CostSheetDraft } from "@/lib/costSheetFlow";
import { readSheetRows, type SheetRow } from "@/lib/sheetText";

const HEADING_ROWS = 6;
const CODE = /\b(code|sku|ref|reference|no|number|id|plu|barcode|ean)\b/;
/** A heading for how many one pack holds: "Case size", "Units per case", "Pack qty". */
const IN_PACK = /\b(case size|case qty|case quantity|pack qty|pack quantity|units? per (case|pack)|per case|per pack|in (a |each )?(case|pack))\b/;
/** What a heading says a column holds. A column named for a code, a selling price or the VAT itself is none of them. */
const HEADINGS: Record<CostRole, (label: string) => boolean> = {
  product: (label) => /\b(product|item|description|name|drink|brand)\b/.test(label) && !CODE.test(label),
  pack: (label) => /\b(pack|size|format|uom)\b/.test(label) && !/\b(price|cost)\b/.test(label) && !IN_PACK.test(label),
  inPack: (label) => IN_PACK.test(label) && !/\b(price|cost)\b/.test(label),
  cost: (label) => /\b(cost|price|net|nett|gross|amount|value|total|each)\b/.test(label) && !/\b(rrp|retail|sell|selling)\b/.test(label)
    && !/^(vat|tax)( amount| total| value)?$/.test(label),
  supplier: (label) => /\b(supplier|vendor|wholesaler|distributor|brewery)\b/.test(label),
  quantity: (label) => (/\b(qty|quantity|cases|packs)\b/.test(label) || /^(ordered|delivered)$/.test(label)) && !/\b(on hand|stock|soh)\b/.test(label) && !IN_PACK.test(label),
  date: (label) => /\bdate\b|\btax point\b/.test(label),
};

const labelOf = (cell: string) => cell.toLowerCase().replace(/[^a-z0-9+£]+/g, " ").trim();
const hasDigit = (row: SheetRow) => row.cells.some((cell) => /\d/.test(cell));

/** The separator that splits the first rows into the most cells. */
function separatorOf(text: string): CostSheetSeparator {
  const cellsWith = (separator: CostSheetSeparator) => readSheetRows(text.slice(0, 4000), separator).slice(0, HEADING_ROWS).reduce((sum, row) => sum + row.cells.length - 1, 0);
  return COST_SHEET_SEPARATORS.reduce((best, separator) => (cellsWith(separator) > cellsWith(best) ? separator : best));
}

/**
 * What the screen starts from: what each column holds, and no other answer. `vatPercent` is the pub's standard rate,
 * shown in the box and used only when the person says VAT is in the costs. `split` is the person's own answer to how
 * the cells are split, when they gave one.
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
  const width = Math.min(COST_COLUMN_MAX, Math.max(0, ...rows.slice(0, skip + 20).map((row) => row.cells.length)));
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
  // A number in a pack is a bare number. A "Case size" of "24 x 330ml" is the pack.
  const inPack = roles.indexOf("inPack");
  if (inPack !== -1 && rows.slice(skip, skip + 20).some((row) => row.cells[inPack] && unitsInPack(row.cells[inPack]!) === null)) roles[inPack] = roles.includes("pack") ? null : "pack";
  return { separator, skip, roles, pack: "", supplier: "", date: "", costFor: null, vat: null, vatPercent: String(vatPercent), figures: null };
}

/** The sheet split another way. Other cells are other columns, so every starting value is read again and every answer goes. What was typed stays. */
export function resplitCostSheet(text: string, vatPercent: number, split: CostSheetSeparator, draft: CostSheetDraft): CostSheetDraft {
  return { ...suggestCostSheet(text, vatPercent, split), pack: draft.pack, supplier: draft.supplier, date: draft.date };
}

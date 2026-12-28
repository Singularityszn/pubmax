// BROWSER-SAFE LEAF. The steps of bringing a sheet of costs in: paste it, answer
// what each column holds, what the cost is for and whether VAT is in it, then
// save. One pure transition (docs/rules/state-machines.md).
//
// NOTHING IS CHOSEN FOR THE PERSON. A part of the draft with no answer is null
// or blank, `answersFrom` names it, and no request goes out until every answer
// is there.
//
// AN ANSWER IS ABOUT THE COLUMNS IT WAS GIVEN FOR. When the cost, the pack, the
// number in a pack or the number of packs moves to another column, `withRole`
// takes back what the cost is for and whether VAT is in it, and the person
// answers again.
//
// THE KEY BELONGS TO THE ATTEMPT. It is made when a save first goes out and
// goes on every retry. A changed answer is a new attempt and drops the key.

import { costPack, FIGURES_NEEDED, holdsCommaFigure, packWord, QUANTITY_NEEDED, type CostRole, type CostSheetAnswers, type CostSheetSeparator } from "@/lib/costSheet";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { packFromWords } from "@/lib/packMaths";
import { PACK_HINT, type CostLineInput } from "@/lib/pubCosts";
import type { ImportSaved } from "@/lib/pubImport";
import { readSheetRows, type SheetRow } from "@/lib/sheetText";

/** The answers as the screen holds them. */
export type CostSheetDraft = {
  separator: CostSheetSeparator;
  skip: number;
  /** What each column holds, by position. Null is a column that is not used. */
  roles: (CostRole | null)[];
  /** One pack for every row, for a sheet with no pack column. */
  pack: string;
  supplier: string;
  date: string;
  costFor: CostSheetAnswers["costFor"] | null;
  vat: "out" | "in" | null;
  vatPercent: string;
  figures: CostSheetAnswers["figures"];
};

const columnOf = (draft: CostSheetDraft, role: CostRole): number | null => {
  const at = draft.roles.indexOf(role);
  return at === -1 ? null : at;
};

/** True when a cost or a number of packs on the sheet holds a comma: the person then says what the comma is. */
export const asksFigures = (draft: CostSheetDraft, rows: readonly SheetRow[]): boolean =>
  holdsCommaFigure(rows, draft.skip, [columnOf(draft, "cost"), columnOf(draft, "quantity")]);

/** The explicit answers a request carries, or what the person still has to say, in the order of the screen. `rows` are the cells of the sheet. */
export function answersFrom(draft: CostSheetDraft, rows: readonly SheetRow[]): CostSheetAnswers | { needs: string[] } {
  const [product, pack, inPack, cost, supplier, quantity, date] = [columnOf(draft, "product"), columnOf(draft, "pack"), columnOf(draft, "inPack"), columnOf(draft, "cost"), columnOf(draft, "supplier"), columnOf(draft, "quantity"), columnOf(draft, "date")];
  const rate = /^\d{1,2}(\.\d)?$/.test(draft.vatPercent.trim()) ? Number(draft.vatPercent) : null;
  const typedPack = costPack(draft.pack);
  const figures = asksFigures(draft, rows) ? draft.figures : null;
  const needs = [
    product === null && "Choose the column that holds the product.",
    pack === null && !draft.pack.trim() && "Choose the pack column, or type one pack for every row.",
    pack === null && draft.pack.trim() && !typedPack && `That is not a pack we can cost. ${PACK_HINT}`,
    cost === null && "Choose the column that holds the cost.",
    supplier === null && !draft.supplier.trim() && "Choose the supplier column, or type the supplier.",
    date === null && !draft.date && "Choose the date column, or give the date of these costs.",
    draft.costFor === null && "Say what the cost is for.",
    draft.costFor === "row" && quantity === null && QUANTITY_NEEDED,
    draft.vat === null && "Say whether VAT is in these costs.",
    draft.vat === "in" && !rate && "Give the VAT rate.",
    figures === null && asksFigures(draft, rows) && FIGURES_NEEDED,
  ].filter((line) => typeof line === "string" && line !== "");
  if (needs.length > 0 || product === null || cost === null || draft.costFor === null || draft.vat === null) return { needs: needs as string[] };
  return {
    separator: draft.separator, skip: draft.skip, columns: { product, pack, inPack, cost, supplier, quantity, date },
    pack: pack === null ? typedPack : null, supplier: supplier === null ? draft.supplier.trim() : null, date: date === null ? draft.date : null,
    costFor: draft.costFor, vat: draft.vat, vatPercent: draft.vat === "in" ? rate : null, figures,
  };
}

/** The parts an answer is about. A cost answered as "without VAT, for one pack" says so of one cost column, one pack and one number of packs. */
const ANSWERED_FOR = ["cost", "pack", "inPack", "quantity"] as const;

/**
 * The draft with one column's part changed. A part sits in one column, so it leaves the column that held it.
 * When a part the two questions are about moves, both answers go and the person gives them again.
 */
export function withRole(draft: CostSheetDraft, column: number, role: CostRole | null): CostSheetDraft {
  const roles = draft.roles.map((held, at) => (at === column ? role : held === role ? null : held));
  const moved = ANSWERED_FOR.some((part) => roles.indexOf(part) !== draft.roles.indexOf(part));
  return { ...draft, roles, ...(moved ? { costFor: null, vat: null } : {}) };
}

export type CostSheetFlow =
  /** The paste box. */
  | { phase: "open"; error: string | null }
  /** The sheet and the answers. `key` is the attempt a save went out with. `saveTried` stays true once any save went out: its answer may have been lost after the lines landed. */
  | { phase: "checked"; text: string; draft: CostSheetDraft; key: string | null; error: string | null; saveTried: boolean }
  | { phase: "saving"; text: string; draft: CostSheetDraft; key: string }
  | { phase: "saved"; saved: ImportSaved };

export type CostSheetEvent =
  | { type: "refused"; message: string }
  | { type: "opened"; text: string; draft: CostSheetDraft }
  | { type: "answered"; draft: CostSheetDraft }
  /** `key` is a new key. It is used only when this draft has no attempt yet. */
  | { type: "save"; key: string }
  | { type: "saved"; key: string; saved: ImportSaved }
  | { type: "failed"; key: string; message: string };

export const COST_SHEET_OPEN: CostSheetFlow = { phase: "open", error: null };

export function transitionCostSheet(state: CostSheetFlow, event: CostSheetEvent): CostSheetFlow {
  switch (event.type) {
    case "refused":
      return state.phase === "open" ? { phase: "open", error: event.message } : state;
    case "opened":
      return state.phase === "open" ? { phase: "checked", text: event.text, draft: event.draft, key: null, error: null, saveTried: false } : state;
    case "answered":
      // No answer changes while a save is out. A changed answer is a new attempt.
      return state.phase === "checked" ? { ...state, draft: event.draft, key: null, error: null } : state;
    case "save":
      // Nothing is saved before every answer is there.
      if (state.phase !== "checked" || "needs" in answersFrom(state.draft, readSheetRows(state.text, state.draft.separator))) return state;
      return { phase: "saving", text: state.text, draft: state.draft, key: state.key ?? event.key };
    case "saved":
      return state.phase === "saving" && state.key === event.key ? { phase: "saved", saved: event.saved } : state;
    case "failed":
      if (state.phase !== "saving" || state.key !== event.key) return state;
      return { phase: "checked", text: state.text, draft: state.draft, key: state.key, error: event.message, saveTried: true };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/** True from the moment a save goes out. Its answer may never come, so the costs are read again when the sheet closes. */
export const costsMayHaveChanged = (flow: CostSheetFlow): boolean => flow.phase === "saved" || flow.phase === "saving" || (flow.phase === "checked" && flow.saveTried);

const longDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * A line as it will be stored, in words a publican checks at a glance: "Peroni, 24 x 330ml", "£25.20 a case",
 * "Without VAT · 2 for £50.40 · Matthew Clark · 3 Dec 2026". `worked` says what was done to the figure on the
 * sheet, when anything was: "Your sheet says 1.05: times 24 in the pack, less 20% VAT." or "Your sheet says 285.00: for all 2 packs."
 */
export function costLineWords(line: CostLineInput, written: string, answers: CostSheetAnswers, currency: PriceCurrency): { name: string; each: string; rest: string; worked: string | null } {
  const units = packFromWords(line.pack)?.units ?? 1;
  const done = [
    answers.costFor === "unit" && units > 1 ? `times ${units} in the pack` : "",
    answers.costFor !== "row" && line.quantity > 1 ? `times ${line.quantity} packs` : "",
    answers.costFor === "row" && line.quantity > 1 ? `for all ${line.quantity} packs` : "",
    answers.vat === "in" ? `less ${answers.vatPercent}% VAT` : "",
  ].filter(Boolean);
  return {
    name: `${line.product}, ${line.pack}`,
    each: `${formatMoneyPence(Math.round(line.costPence / line.quantity), currency)} ${packWord(line.pack)}`,
    rest: ["Without VAT", line.quantity > 1 ? `${line.quantity} for ${formatMoneyPence(line.costPence, currency)}` : "", line.supplier, longDay.format(new Date(line.invoiceDate))].filter(Boolean).join(" · "),
    worked: done.length > 0 ? `Your sheet says ${written}: ${done.join(", ")}.` : null,
  };
}

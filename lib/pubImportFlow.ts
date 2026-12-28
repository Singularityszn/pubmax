// BROWSER-SAFE LEAF. The steps of bringing a sheet in: paste it, check what it
// reads as, then save. One pure transition (docs/rules/state-machines.md).
//
// WHAT IS SAVED IS WHAT WAS SHOWN. An answer stays beside the request that
// produced it, and a save sends that request again. A request that failed or
// was overtaken leaves no trace.

import type { BusinessImport, ImportMapping, StockLineRead } from "@/lib/pubImport";

/** What the operator knows that the sheet does not say. */
export type ImportAnswersSent = { mapping?: ImportMapping; supplier?: string; pack?: string };
export type ImportRequest = { text: string; answers: ImportAnswersSent; confirm: boolean };
/** An answer on screen, and the request it answers. */
type Shown = { read: BusinessImport; from: ImportRequest };

/**
 * `saveTried`: a save went out for this sheet. Its answer may have been lost
 * after the lines landed, so the caller reads the list again when this closes.
 */
export type ImportFlow =
  /** The paste box. */
  | { phase: "open"; error: string | null }
  /** A request is out. `shown` is the last answer, kept on screen until this one lands. */
  | { phase: "asking"; ask: number; request: ImportRequest; shown: Shown | null; saveTried: boolean }
  /** What the sheet reads as. Nothing is saved yet, unless a save went out and its answer never came. */
  | { phase: "checked"; shown: Shown; error: string | null; saveTried: boolean }
  | { phase: "saved"; read: BusinessImport };

export type ImportFlowEvent =
  | { type: "refused"; message: string }
  | { type: "asked"; ask: number; request: ImportRequest }
  | { type: "answered"; ask: number; read: BusinessImport }
  | { type: "failed"; ask: number; message: string };

export const IMPORT_OPEN: ImportFlow = { phase: "open", error: null };

export function transitionImport(state: ImportFlow, event: ImportFlowEvent): ImportFlow {
  switch (event.type) {
    case "refused":
      return state.phase === "open" ? { phase: "open", error: event.message } : state;
    case "asked": {
      // Nothing is asked after a save or while one is out, and nothing is saved that is not on screen.
      if (state.phase === "saved" || (state.phase === "asking" && state.request.confirm)) return state;
      const shown = state.phase === "open" ? null : state.shown;
      if (event.request.confirm && !shown) return state;
      return { phase: "asking", ask: event.ask, request: event.request, shown, saveTried: event.request.confirm || (state.phase !== "open" && state.saveTried) };
    }
    case "answered":
      // An answer to an earlier request changes nothing.
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return event.read.saved
        ? { phase: "saved", read: event.read }
        : { phase: "checked", shown: { read: event.read, from: state.request }, error: null, saveTried: state.saveTried };
    case "failed":
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return state.shown
        ? { phase: "checked", shown: state.shown, error: event.message, saveTried: state.saveTried }
        : { phase: "open", error: event.message };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/** True from the moment a save goes out. Its answer may never come, so the list is read again whatever was asked after it. */
export const listMayHaveChanged = (flow: ImportFlow): boolean => flow.phase === "saved" || (flow.phase !== "open" && flow.saveTried);

/** An answer of the import, and not a page or an empty body that came back with a 200. */
export function isImportAnswer(body: unknown, confirm = false): body is BusinessImport {
  const answer = body as Partial<BusinessImport> | null;
  if (!answer || answer.kind !== "stock" || !answer.list || !answer.mapping || typeof answer.mapping !== "object") return false;
  const { list, saved, lines, problems } = answer;
  const strings = (values: unknown) => Array.isArray(values) && values.every((value) => typeof value === "string");
  return typeof answer.headed === "boolean" && [answer.columns, answer.missing, answer.unread].every(strings)
    && Object.values(answer.mapping).every((value) => value === null || Number.isInteger(value))
    && [answer.rowCount, list.fresh, list.held, list.counts, list.fits].every(Number.isInteger)
    && Array.isArray(lines) && lines.every((line) => line && Number.isInteger(line.row)
      && [line.name, line.supplier, line.pack].every((value) => typeof value === "string")
      && [line.onList, line.countLands, line.parTyped, line.tied].every((value) => typeof value === "boolean")
      && Number.isInteger(line.parTenths) && ((!line.countLands && line.countTenths === null) || Number.isInteger(line.countTenths)))
    && Array.isArray(problems) && problems.every((row) => row && Number.isInteger(row.row) && typeof row.reason === "string" && typeof row.name === "string")
    && (confirm ? !!saved && typeof saved.unfinished === "boolean" && [saved.added, saved.alreadyThere, saved.refused].every(Number.isInteger) : saved === null);
}

/** A part of a line that one typed answer can give to every row, when the sheet has no column for it. */
export const FOR_EVERY_ROW = [["supplier", 80], ["pack", 40]] as const;
const PART_WORDS: Record<string, string> = { name: "the name", supplier: "the supplier", pack: "the pack", par: "the par", count: "the count", tied: "what comes from your landlord" };

/** What the operator has to say before any row reads. A sheet from a till often has no pack column, so the column is not the only way forward. */
export const whatToChoose = (missing: readonly string[]): string => missing.map((field) =>
  `Choose the column that holds ${PART_WORDS[field] ?? field}${FOR_EVERY_ROW.some(([part]) => part === field) ? `, or type one ${field} for every row` : ""}.`).join(" ");

/**
 * The columns after one change. A part of a line that still needs its column is left out until the operator names it:
 * a column sent as null says "not on my sheet".
 */
export function remapped(read: Pick<BusinessImport, "mapping" | "missing">, answered: ImportMapping | undefined, field: string, column: number | null): ImportMapping {
  const held = answered ?? Object.fromEntries(Object.entries(read.mapping).filter(([key]) => !read.missing.includes(key)));
  return { ...held, [field]: column };
}

/** The answers after one column change. A part that gets its column stops taking the answer typed for every row, which the screen no longer shows. */
export function recolumned(read: Pick<BusinessImport, "mapping" | "missing">, answers: ImportAnswersSent, field: string, column: number | null): ImportAnswersSent {
  const next: ImportAnswersSent = { ...answers, mapping: remapped(read, answers.mapping, field, column) };
  if (column !== null && (field === "supplier" || field === "pack")) delete next[field];
  return next;
}

type Folded<Line> = { line: Line; /** A new line the list has no room for. A save leaves it out. */ noRoom: boolean };
/**
 * The lines in the order the screen lists them. `always` is never folded away: a line the pub holds that takes the
 * sheet's count, and a new line the list has no room for. `first` and `more` are the lines that land as the sheet says
 * or stay as they are, split at the fold.
 */
export function foldLines<Line extends Pick<StockLineRead, "onList" | "countLands">>(
  lines: readonly Line[], fits: number, shown: number,
): { always: Folded<Line>[]; first: Folded<Line>[]; more: Folded<Line>[] } {
  let fresh = 0;
  const marked = lines.map((line) => ({ line, noRoom: !line.onList && (fresh += 1) > fits }));
  const always = marked.filter(({ line, noRoom }) => noRoom || (line.onList && line.countLands));
  const rest = marked.filter((entry) => !always.includes(entry));
  return { always, first: rest.slice(0, shown), more: rest.slice(shown) };
}

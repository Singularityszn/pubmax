// Bringing a sheet in: a save sends the request whose answer is on screen, never one that failed or was overtaken.

import { describe, expect, it } from "vitest";

import { transitionDownload, type DownloadState } from "@/lib/pubDownloadFlow";
import type { BusinessImport, StockLineRead } from "@/lib/pubImport";
import { foldLines, IMPORT_OPEN, isImportAnswer, listMayHaveChanged, recolumned, remapped, transitionImport, whatToChoose, type ImportFlow, type ImportFlowEvent, type ImportRequest } from "@/lib/pubImportFlow";

const answer = (saved: BusinessImport["saved"] = null) =>
  ({ kind: "stock", headed: true, columns: [], mapping: {}, missing: [], unread: [], rowCount: 1, lines: [], problems: [], list: { fresh: 0, held: 0, counts: 0, fits: 0 }, saved }) satisfies BusinessImport;
const first: ImportRequest = { text: "sheet", answers: {}, confirm: false };
const changed: ImportRequest = { text: "sheet", answers: { mapping: { pack: 3 } }, confirm: false };
const save: ImportRequest = { ...first, confirm: true };
const [preview, again, written] = [answer(), answer(), answer({ added: 1, alreadyThere: 0, refused: 0, unfinished: false })];

const asking: ImportFlow = { phase: "asking", ask: 1, request: first, shown: null, saveTried: false };
const checked: ImportFlow = { phase: "checked", shown: { read: preview, from: first }, error: null, saveTried: false };
const changing: ImportFlow = { phase: "asking", ask: 2, request: changed, shown: checked.shown, saveTried: false };
const saving: ImportFlow = { phase: "asking", ask: 3, request: save, shown: checked.shown, saveTried: true };
/** The save's answer never came. It may have landed. */
const unsure: ImportFlow = { ...checked, error: "no", saveTried: true };
const saved: ImportFlow = { phase: "saved", read: written };

describe("the steps of bringing a sheet in", () => {
  it.each<[string, ImportFlow, ImportFlowEvent, ImportFlow]>([
    ["a file that cannot be read is refused at the paste box", IMPORT_OPEN, { type: "refused", message: "no" }, { phase: "open", error: "no" }],
    ["the first check goes out", IMPORT_OPEN, { type: "asked", ask: 1, request: first }, asking],
    ["a newer check supersedes the first", asking, { type: "asked", ask: 2, request: changed }, { ...asking, ask: 2, request: changed }],
    ["its answer is shown beside its request", asking, { type: "answered", ask: 1, read: preview }, checked],
    ["a first check that fails returns to the paste box", asking, { type: "failed", ask: 1, message: "no" }, { phase: "open", error: "no" }],
    ["a column change goes out and the last answer stays on screen", checked, { type: "asked", ask: 2, request: changed }, changing],
    ["its answer replaces the last one, with the request that produced it", changing, { type: "answered", ask: 2, read: again },
      { phase: "checked", shown: { read: again, from: changed }, error: null, saveTried: false }],
    ["a column change that fails leaves the last answer and its own request", changing, { type: "failed", ask: 2, message: "no" }, { ...checked, error: "no" }],
    ["a save goes out", checked, { type: "asked", ask: 3, request: save }, saving],
    ["a save that lands is the end", saving, { type: "answered", ask: 3, read: written }, saved],
    ["a save that fails returns to what was shown, and the list may have changed", saving, { type: "failed", ask: 3, message: "no" }, unsure],
    ["a check after a save that failed still knows the list may have changed", unsure, { type: "asked", ask: 4, request: changed },
      { phase: "asking", ask: 4, request: changed, shown: checked.shown, saveTried: true }],
  ])("%s", (_name, state, event, next) => {
    expect(transitionImport(state, event)).toEqual(next);
  });

  it.each<[string, ImportFlow, ImportFlowEvent]>([
    ["an answer to an earlier request", changing, { type: "answered", ask: 1, read: again }],
    ["a failure of an earlier request", changing, { type: "failed", ask: 1, message: "no" }],
    ["an answer when nothing was asked", checked, { type: "answered", ask: 1, read: again }],
    ["a failure when nothing was asked", IMPORT_OPEN, { type: "failed", ask: 1, message: "no" }],
    ["a refused file once a sheet is on screen", checked, { type: "refused", message: "no" }],
    ["a request after the save", saved, { type: "asked", ask: 4, request: first }],
    ["a request while a save is out", saving, { type: "asked", ask: 4, request: changed }],
    ["a save with nothing on screen", IMPORT_OPEN, { type: "asked", ask: 1, request: save }],
  ])("%s changes nothing", (_name, state, event) => {
    expect(transitionImport(state, event)).toBe(state);
  });

  it("knows the list may have changed from the moment a save goes out, whatever is asked after it", () => {
    const changingAfterLostSave: ImportFlow = { phase: "asking", ask: 4, request: changed, shown: checked.shown, saveTried: true };
    expect([IMPORT_OPEN, asking, checked, changing].map(listMayHaveChanged)).toEqual([false, false, false, false]);
    expect([saving, unsure, changingAfterLostSave, saved].map(listMayHaveChanged)).toEqual([true, true, true, true]);
  });

  it("takes only an answer of the import as an answer", () => {
    expect(isImportAnswer(preview)).toBe(true);
    expect(isImportAnswer({ ...preview, columns: undefined })).toBe(false);
    expect(isImportAnswer({ ...preview, lines: [null] })).toBe(false);
    expect(isImportAnswer(preview, true)).toBe(false);
    expect(isImportAnswer(written, true)).toBe(true);
    for (const body of [{}, null, "ok", [], { lines: [] }, { lines: [], problems: [], missing: "name" }, { lines: [], problems: [], missing: [] }, { ...preview, list: null }]) expect(isImportAnswer(body), JSON.stringify(body)).toBe(false);
  });

  it("says what each part of a line still needs, and offers one answer for every row where the sheet has no such column", () => {
    expect(whatToChoose(["name"])).toBe("Choose the column that holds the name.");
    // An EPOS export has no pack column, so the column is not the only way forward.
    expect(whatToChoose(["pack"])).toBe("Choose the column that holds the pack, or type one pack for every row.");
    expect(whatToChoose(["name", "supplier", "pack", "count"])).toBe([
      "Choose the column that holds the name.", "Choose the column that holds the supplier, or type one supplier for every row.",
      "Choose the column that holds the pack, or type one pack for every row.", "Choose the column that holds the count.",
    ].join(" "));
    expect(whatToChoose([])).toBe("");
  });

  it("leaves a part of a line that still needs its column unsaid, so a change to another column does not answer it", () => {
    const read = { mapping: { name: 0, supplier: 1, pack: 2, par: null, count: null, tied: null }, missing: ["count"] };
    expect(remapped(read, undefined, "par", 5)).toEqual({ name: 0, supplier: 1, pack: 2, par: 5, tied: null });
    expect(remapped(read, undefined, "count", null)).toEqual({ name: 0, supplier: 1, pack: 2, par: null, tied: null, count: null });
    expect(remapped(read, { name: 0, par: 5 }, "count", 4)).toEqual({ name: 0, par: 5, count: 4 });
  });

  it("drops the one pack typed for every row when the pack gets its column, so no row takes an answer the screen no longer shows", () => {
    const read = { mapping: { name: 0, supplier: null, pack: null }, missing: [] };
    const typed = { mapping: { name: 0 }, supplier: "Fennel & Hart", pack: "11 gal keg" };
    expect(recolumned(read, typed, "pack", 2)).toEqual({ mapping: { name: 0, pack: 2 }, supplier: "Fennel & Hart" });
    expect(recolumned(read, typed, "supplier", 1)).toEqual({ mapping: { name: 0, supplier: 1 }, pack: "11 gal keg" });
    // "Not on my sheet" keeps the typed answer, and so does a change to another part.
    expect(recolumned(read, typed, "pack", null)).toEqual({ ...typed, mapping: { name: 0, pack: null } });
    expect(recolumned(read, typed, "par", 3)).toEqual({ ...typed, mapping: { name: 0, par: 3 } });
  });

  it("never folds away a held line that takes a count or a new line the list has no room for", () => {
    const line = (row: number, onList: boolean, countLands: boolean) => ({ row, name: `Ale ${row}`, onList, countLands }) as StockLineRead & { row: number };
    const lines = [line(2, false, true), line(3, true, false), line(4, false, false), line(5, false, false), line(6, true, true), line(7, false, false), line(8, false, false)];
    // The list has room for three of the five new lines: rows 2, 4 and 5. Rows 7 and 8 are refused at the save.
    const folded = foldLines(lines, 3, 3);
    expect(folded.always.map((entry) => [entry.line.row, entry.noRoom])).toEqual([[6, false], [7, true], [8, true]]);
    expect(folded.first.map((entry) => entry.line.row)).toEqual([2, 3, 4]);
    expect(folded.more.map((entry) => entry.line.row)).toEqual([5]);
    // With room for every line, the fold holds only lines that land as the sheet says or stay as they are.
    expect(foldLines(lines, 5, 3).always.map((entry) => entry.line.row)).toEqual([6]);
  });
});

describe("downloading a pub list", () => {
  const sheets = [{ name: "stock", title: "Stock list" }];
  const ready: DownloadState = { phase: "ready", sheets };
  const asking: DownloadState = { phase: "asking", sheets, attempt: 2 };
  const failed: DownloadState = { phase: "failed", sheets };
  it.each([
    [ready, { type: "ask", attempt: 2 }, asking],
    [failed, { type: "ask", attempt: 2 }, asking],
    [{ ...asking, sheets: null }, { type: "done", attempt: 2, sheets }, ready],
    [asking, { type: "done", attempt: 2 }, ready],
    [asking, { type: "failed", attempt: 2 }, failed],
    [asking, { type: "done", attempt: 1 }, asking],
    [asking, { type: "ask", attempt: 3 }, asking],
  ] as const)("keeps the list through %j and %j", (state, event, next) => {
    const result = transitionDownload(state, event);
    if (state === next) expect(result).toBe(state);
    else expect(result).toEqual(next);
  });
});

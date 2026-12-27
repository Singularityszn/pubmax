// Bringing a sheet in: a save sends the request whose answer is on screen, never one that failed or was overtaken.

import { describe, expect, it } from "vitest";

import type { BusinessImport } from "@/lib/pubImport";
import { IMPORT_OPEN, transitionImport, type ImportFlow, type ImportFlowEvent, type ImportRequest } from "@/lib/pubImportFlow";

const answer = (saved: BusinessImport["saved"] = null) =>
  ({ kind: "stock", headed: true, columns: [], mapping: {}, missing: [], rowCount: 1, lines: [], problems: [], list: null, reading: null, saved }) as BusinessImport;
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
});

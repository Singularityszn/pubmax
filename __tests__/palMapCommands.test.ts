import { afterEach, describe, expect, it } from "vitest";

import {
  applyPalMapCommand,
  groundPalMapResult,
  readPalMapState,
  resetPalMap,
  type PalMapPick,
} from "@/lib/palMapCommands";

const pick = (venueId: string, number = 1): PalMapPick => ({ venueId, name: `Pub ${venueId}`, lat: 51.5, lng: -0.1, number });

afterEach(() => resetPalMap());

describe("Pal picks on the main map", () => {
  it("refuses a pub the grounded result never named, and keeps the picks it had", () => {
    groundPalMapResult(["a", "b"]);
    applyPalMapCommand({ kind: "showPicks", picks: [pick("a")] });
    const before = readPalMapState();
    expect(applyPalMapCommand({ kind: "showPicks", picks: [pick("a"), pick("invented")] })).toBe(false);
    expect(readPalMapState()).toBe(before);
  });

  it("forgets the old grounded set when a new result lands", () => {
    groundPalMapResult(["a"]);
    groundPalMapResult(["b"]);
    expect(applyPalMapCommand({ kind: "showPicks", picks: [pick("a")] })).toBe(false);
    expect(applyPalMapCommand({ kind: "showPicks", picks: [pick("b")] })).toBe(true);
  });

  it("removes retired grounding and renumbers surviving picks", () => {
    groundPalMapResult(["a", "b"]);
    applyPalMapCommand({ kind: "showPicks", picks: [pick("a"), pick("b")] });
    groundPalMapResult(["b"]);
    expect(readPalMapState().picks).toEqual([pick("b")]);
    groundPalMapResult([]);
    expect(readPalMapState().picks).toEqual([]);
  });

  it("moves the view to a pick only when the person asked for it by number", () => {
    groundPalMapResult(["a", "b"]);
    applyPalMapCommand({ kind: "showPicks", picks: [pick("a"), { ...pick("b"), lat: 51.52, lng: -0.12 }] });
    applyPalMapCommand({ kind: "focusPick", number: 1 });
    expect(readPalMapState().view).toBeNull();
    expect(applyPalMapCommand({ kind: "focusPick", number: 2, move: true })).toBe(true);
    const { view, sequence } = readPalMapState();
    expect(view?.points).toEqual([{ lat: 51.52, lng: -0.12 }]);
    expect(view!.sequence).toBeGreaterThan(sequence);
    applyPalMapCommand({ kind: "focusPick", number: 1 });
    expect(readPalMapState().view).toBe(view);
    expect(applyPalMapCommand({ kind: "focusPick", number: 5, move: true })).toBe(false);
    expect(readPalMapState().view).toBe(view);
  });
});

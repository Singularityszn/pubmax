import { describe, it, expect } from "vitest";

import {
  browseSelectionUrl,
  cleanMapUrl,
  isPairedPint,
  isSelectionSentinel,
  PUBMAX_SELECTION_SENTINEL,
  selectionResolution,
  selectionSentinel,
  selectionSentinelVenueId,
  selectionTransition,
} from "@/lib/mapSelectionHistory";

describe("selection sentinel guards", () => {
  it("recognises a well-formed sentinel", () => {
    const state = selectionSentinel("venue-abc");
    expect(state).toEqual({ pubmaxSelection: PUBMAX_SELECTION_SENTINEL, venueId: "venue-abc" });
    expect(isSelectionSentinel(state)).toBe(true);
    expect(selectionSentinelVenueId(state)).toBe("venue-abc");
  });
});

describe("cleanMapUrl", () => {
  it("keeps a sign-in save only with the original selection", () => {
    const search = "?sel=pub-a&savePub=receipt";
    expect(cleanMapUrl("/map", search)).toBe("/map");
    expect(browseSelectionUrl("/map", search, "pub-a")).toBe(`/map${search}`);
    expect(browseSelectionUrl("/map", search, "pub-b")).toBe("/map?sel=pub-b");
  });

  it("does not carry pub A's table ask or offer through Back and selection of pub B", () => {
    const back = new URL(cleanMapUrl("/map", "?sel=pub-a&table=8&offer=1797804000000&food=1"), "https://pubmaxxing.com");
    expect(back.pathname + back.search).toBe("/map?food=1");
    expect(browseSelectionUrl(back.pathname, back.search, "pub-b")).toBe("/map?food=1&sel=pub-b");
  });
});

describe("browseSelectionUrl", () => {
  it("shows a paired pint only for the selected pub and leaves coffee on the map", () => {
    const search = "?drink=coffee&sel=pub-a&pairedPint=pub-a";
    expect(isPairedPint(true, new URLSearchParams(search), "pub-a")).toBe(true);
    expect(isPairedPint(true, new URLSearchParams(search), "pub-b")).toBe(false);
    expect(isPairedPint(false, new URLSearchParams(search), "pub-a")).toBe(false);
    expect(browseSelectionUrl("/map", search, "pub-a")).toBe(`/map${search}`);
    expect(browseSelectionUrl("/map", search, "pub-b")).toBe("/map?drink=coffee&sel=pub-b");
    expect(cleanMapUrl("/map", search)).toBe("/map?drink=coffee");
  });

  it("keeps a report's serving only at its original pub", () => {
    const search = "?sel=pub-a&log=1&logDrink=Fixture+Ale&logMeasure=half";
    expect(browseSelectionUrl("/map", search, "pub-a")).toBe(`/map${search}`);
    expect(browseSelectionUrl("/map", search, "pub-b")).toBe("/map?sel=pub-b&log=1");
  });

  it("drops the previous pub's table ask or offer on a direct selection change", () => {
    expect(browseSelectionUrl("/map", "?sel=pub-a&table=8&offer=1797804000000&food=1", "pub-b"))
      .toBe("/map?sel=pub-b&food=1");
  });
});

describe("selectionTransition", () => {
  it("pushes on the first selection from a clean Map", () => {
    expect(selectionTransition({ prev: "", next: "v1", currentSentinelVenueId: null })).toEqual({
      kind: "push",
      venueId: "v1",
    });
  });
});

describe("selectionResolution", () => {
  it("canonicalises the selected Venue when its id really moved", () => {
    expect(selectionResolution({
      requestedVenueId: "venue-merged",
      canonicalVenueId: "venue-canonical",
      currentVenueId: "venue-merged",
      liveSelectedVenueId: "venue-merged",
    })).toEqual({ kind: "canonicalise", venueId: "venue-canonical" });
  });

  it("leaves a URL that has already moved on alone", () => {
    expect(selectionResolution({
      requestedVenueId: "venue-merged",
      canonicalVenueId: "venue-canonical",
      currentVenueId: null,
      liveSelectedVenueId: "venue-somewhere-else",
    })).toEqual({ kind: "none" });
    expect(selectionResolution({
      requestedVenueId: "",
      canonicalVenueId: "venue-canonical",
      currentVenueId: null,
      liveSelectedVenueId: null,
    })).toEqual({ kind: "none" });
  });
});

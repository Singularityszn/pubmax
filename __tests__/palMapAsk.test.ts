import { describe, expect, it, vi } from "vitest";

import {
  palFindListedVenue,
  palLastNamedVenue,
  palMapAskTarget,
  palPubAskVenue,
} from "@/lib/palMapAsk";
import { palVoiceMapIntent } from "@/lib/palVoiceTranscript";

const VENUES = [
  { id: "venue-lyceum", name: "The Lyceum Tavern" },
  { id: "venue-lamb", name: "The Lamb" },
  { id: "venue-queens", name: "The Queen's Head" },
  { id: "venue-crown-1", name: "The Crown" },
  { id: "venue-crown-2", name: "The Crown" },
  { id: "venue-ship", name: "Ship" },
  { id: "venue-cork", name: "Cork & Bottle", sourceName: "Cork and Bottle Wine Bar" },
];

// Every line the Pal's map door reads as "one pub", spoken or typed, and what
// it names. `null` is a line that is not one, so it goes to the Pal (or, for a
// plain map ask, opens the map as before).

describe("palMapAskTarget", () => {
  it.each([
    ["Where is The Lamb? Show me the map.", "the lamb", "venue-lamb"],
    ["Open the full map. Where is The Lyceum Tavern?", "the lyceum tavern", "venue-lyceum"],
    ["Show The Lamb on the map. Open the map.", "the lamb", "venue-lamb"],
    ["Where is The Crown? Show me the map.", "the crown", null],
    ["Where is The Missing Pub? Show me the map.", "the missing pub", null],
    ["Where is The Lamb? Open the full map for tonight.", "the lamb", "venue-lamb"],
    ["Open the full map for tonight. Where is The Lyceum Tavern?", "the lyceum tavern", "venue-lyceum"],
  ])("resolves the surviving named request: %s", async (text, name, id) => {
    const evidence = "Show the source and date for any price you use.";
    for (const query of [text, `${evidence} ${text}`, `${text} ${evidence}`]) {
      expect(palMapAskTarget(query)).toEqual({ kind: "named", name });
      expect(palVoiceMapIntent(query, false)).toBe("pub");
      const venue = await palPubAskVenue(query, {
        lastVenue: VENUES[0]!, palLines: ["Try The Lyceum Tavern."], loadVenues: async () => VENUES,
      });
      expect(venue?.id ?? null).toBe(id);
    }
  });
});

describe("palFindListedVenue", () => {
  it("names nothing for a name several pubs share, or no listed pub", () => {
    expect(palFindListedVenue("the crown", VENUES)).toBeNull();
    expect(palFindListedVenue("a quiet pub", VENUES)).toBeNull();
  });
});

describe("palLastNamedVenue", () => {
  it("never opens an older pub in place of an ambiguous newer one, or a one-word name", () => {
    expect(palLastNamedVenue(["Try The Lamb.", "The Crown is quiet now."], VENUES)).toBeNull();
    expect(palLastNamedVenue(["Ship it to me."], VENUES)).toBeNull();
  });
});

describe("palPubAskVenue", () => {
  it("names nothing for \"there\" when the Pal has named nothing", async () => {
    const loadVenues = vi.fn(async () => VENUES);
    expect(await palPubAskVenue("take me there", { lastVenue: null, palLines: [], loadVenues })).toBeNull();
    expect(loadVenues).not.toHaveBeenCalled();
  });
});

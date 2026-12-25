// @vitest-environment jsdom

// A PUB'S WIKIDATA HISTORY JOINS ON OSM'S OWN wikidata TAG, SAYS ONLY WHAT
// WIKIDATA RECORDS, AND NEVER BORROWS A BRAND'S (owner decision, 16 Oct 2026).
//
// public/data/osm_wikidata/london.json (OpenStreetMap, ODbL) says which item a
// London pub is; public/data/wikidata_history/london.json (Wikidata, CC0) holds
// that item's statements. lib/wikidataHistory.ts joins them, prints each through
// one closed template, links the exact statement and dates it. A missing link,
// item or pack answers nothing.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildOsmWikidataLinks, parseQid } from "@/scripts/lib/osmWikidataLinks.mjs";
import {
  buildWikidataHistoryPack,
} from "@/scripts/lib/wikidataHistoryPack.mjs";
import {
  parseOsmWikidataLinks,
  parseWikidataHistory,
  qidForVenueId,
  wikidataHistoryForVenue,
} from "@/lib/wikidataHistory";
import VenueWikidataHistory from "@/components/map/VenueWikidataHistory";
import { READ_PHASE_DELAY_MS } from "@/lib/useStaggeredRead";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FETCHED_AT = "2026-10-06T00:13:28.443Z";
const READ_AT = "2026-10-16T09:00:00.000Z";

function pub(type: string, id: number, tags: Record<string, string>, lat = 51.5, lon = -0.1) {
  return { type, id, lat, lon, tags: { amenity: "pub", ...tags } };
}

describe("the OSM link pack", () => {
  it("keeps one row per London pub naming an item no other London pub names", () => {
    const pack = buildOsmWikidataLinks({
      chunks: [
        {
          elements: [
            pub("node", 1, { name: "Prospect of Whitby", wikidata: "Q7250391" }),
            pub("node", 2, { name: "Chain A", wikidata: "Q100" }),
            pub("node", 3, { name: "Chain B", wikidata: "Q100" }),
            pub("node", 4, { name: "Branded", wikidata: "Q200", "brand:wikidata": "Q200" }),
            pub("node", 5, { name: "Bad", wikidata: "wikipedia:en" }),
            pub("node", 6, { name: "Leeds", wikidata: "Q300" }, 53.8, -1.55),
          ],
        },
      ],
      seedPubs: [{ osmId: "node/1", curatedRef: { source: "curated-london-slim", id: "venue-prospect" } }],
      fetchedAt: FETCHED_AT,
    });
    expect(pack.links).toEqual([["n1", "Q7250391", "venue-prospect"]]);
    expect(pack.counts).toMatchObject({ londonPubs: 5, tagged: 5, unreadableTag: 1, brandTag: 1, sharedItem: 2, linked: 1 });
    expect(pack).toMatchObject({ license: "ODbL 1.0", fetchedAt: FETCHED_AT });
    expect(parseQid(" Q42 ")).toBe("Q42");
    expect(parseQid("Q0")).toBeNull();
  });
});

function binding(qid: string, prop: string, value: string, extra: Record<string, string> = {}) {
  return {
    item: { value: `http://www.wikidata.org/entity/${qid}` },
    prop: { value: prop },
    value: { value },
    ...Object.fromEntries(Object.entries(extra).map(([key, v]) => [key, { value: v }])),
  };
}

describe("the runtime join", () => {
  const links = parseOsmWikidataLinks({
    version: 1,
    fetchedAt: FETCHED_AT,
    links: [["n1", "Q7250391", "venue-prospect"], ["w2", "Q55", null], ["junk", "Q1", null]],
  });
  const history = parseWikidataHistory(
    buildWikidataHistoryPack({
      wanted: new Set(["Q7250391"]),
      retrievedAt: READ_AT,
      bindings: [
        binding("Q7250391", "P571", "+1520-00-00T00:00:00Z", { precision: "9" }),
        binding("Q7250391", "P1435", "x", { valueLabel: "Grade II* listed building" }),
      ],
    }),
  );

  it("reaches a curated pub by its link and a base pub by its own id", () => {
    expect(links && qidForVenueId("venue-prospect", links)).toBe("Q7250391");
    expect(links && qidForVenueId("venue-uk-n1", links)).toBe("Q7250391");
    expect(links && qidForVenueId("venue-other", links)).toBeNull();
    expect(wikidataHistoryForVenue("venue-prospect", links, history)).toEqual([
      {
        source: "wikidata",
        fact: "Inception recorded as 1520.",
        sourceRef: "https://www.wikidata.org/wiki/Q7250391#P571",
        observedAt: READ_AT,
      },
      {
        source: "wikidata",
        fact: "Heritage designation recorded as Grade II* listed building.",
        sourceRef: "https://www.wikidata.org/wiki/Q7250391#P1435",
        observedAt: READ_AT,
      },
    ]);
  });

  it("answers nothing, never a no, when a link, an item or a pack is missing", () => {
    expect(wikidataHistoryForVenue("venue-uk-w2", links, history)).toEqual([]);
    expect(wikidataHistoryForVenue("venue-other", links, history)).toEqual([]);
    expect(wikidataHistoryForVenue("venue-prospect", links, null)).toEqual([]);
    expect(wikidataHistoryForVenue("venue-prospect", null, history)).toEqual([]);
  });
});

describe("the base pub sheet line", () => {
  let root: Root;
  let container: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function show(facts: unknown[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn<(url: string) => Promise<Response>>(async () => new Response(JSON.stringify({ facts }), { status: 200 })),
    );
    act(() => root.render(createElement(VenueWikidataHistory, { venueId: "venue-uk-n1", venueName: "Prospect of Whitby" })));
    await act(async () => {
      vi.advanceTimersByTime(READ_PHASE_DELAY_MS[2]);
      await Promise.resolve();
    });
    for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
  }

  it("prints only the dated, linked Wikidata statements, with the source and the read day", async () => {
    await show([
      { source: "nhle", fact: "Grade II* listed public house.", observedAt: READ_AT },
      // The name-keyed cache: undated, possibly another pub of the same name.
      { source: "wikidata", fact: "pub in Wapping, London" },
      {
        source: "wikidata",
        fact: "Inception recorded as 1520.",
        sourceRef: "https://www.wikidata.org/wiki/Q7250391#P571",
        observedAt: READ_AT,
      },
    ]);
    const items = [...container.querySelectorAll(".unverifiedPubHistory li")];
    expect(items.map((item) => item.textContent)).toEqual(["Inception recorded as 1520."]);
    expect(items[0]?.querySelector("a")?.getAttribute("href")).toBe("https://www.wikidata.org/wiki/Q7250391#P571");
    expect(container.querySelector(".unverifiedPubHistorySource")?.textContent).toBe("Wikidata (CC0), read 16 Oct 2026");
  });
});

describe("the heritage read", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/wikidataHistory.server");
    vi.doUnmock("@/lib/serverEnv");
    vi.resetModules();
  });

  it("carries the exact Wikidata facts, dated, ahead of anything keyed by name", async () => {
    vi.resetModules();
    const exact = {
      source: "wikidata" as const,
      fact: "Inception recorded as 1520.",
      sourceRef: "https://www.wikidata.org/wiki/Q7250391#P571",
      observedAt: READ_AT,
    };
    const read = vi.fn(async (venueId: string) => ({
      status: "ready" as const,
      facts: venueId === "venue-uk-n1" ? [exact] : [],
    }));
    vi.doMock("@/lib/wikidataHistory.server", () => ({ packWikidataHistoryForVenueWithStatus: read }));
    vi.doMock("@/lib/serverEnv", () => ({ assertServerEnv: () => {}, assertProductionSecrets: () => {} }));
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const { retrieveHeritageWithStatus } = await import("@/lib/heritage");

    const result = await retrieveHeritageWithStatus({ venueId: "venue-uk-n1", venueName: "Prospect of Whitby" });
    expect(read).toHaveBeenCalledWith("venue-uk-n1");
    expect(result.facts[0]).toEqual(exact);

    // No venue id, no exact join: the pack is not asked.
    read.mockClear();
    await retrieveHeritageWithStatus({ venueName: "Prospect of Whitby" });
    expect(read).not.toHaveBeenCalled();
  });
});

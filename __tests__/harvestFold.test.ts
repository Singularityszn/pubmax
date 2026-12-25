import { describe, expect, it } from "vitest";

import {
  HarvestFoldError,
  canonicalOsmId,
  heritageFactFromOverlay,
  loreNameTownGate,
  overlayLookupKeys,
  parseFoldStatsMarkdown,
  parseOverlayJsonl,
  parseOverlayRow,
  parsePublicOverlay,
  reconcileFoldStats,
  summariseOverlay,
  overlayRowsFromHarvestRecords,
} from "@/lib/harvestFold";
import { parseUkBaseShard } from "@/lib/ukBasePubs";
import { slimVenueToPin } from "@/lib/slimPins";
import { defined } from "@/__tests__/helpers/defined";

const LORE_TEXT =
  "The Red Lion in Clapham has stood on the common since the eighteenth century.";

function row(overrides: Record<string, unknown> = {}) {
  return {
    osmId: "node/123",
    name: "The Red Lion",
    town: "Clapham",
    website: "https://redlion.example/",
    menuUrl: "https://redlion.example/menu",
    matchedLore: {
      text: LORE_TEXT,
      citations: ["https://history.example/red-lion-clapham"],
    },
    sources: ["https://redlion.example/", "https://history.example/red-lion-clapham"],
    ...overrides,
  };
}

describe("loreNameTownGate", () => {
  it("passes only when every name token and the town sit in the lore text", () => {
    expect(loreNameTownGate(LORE_TEXT, "The Red Lion", "Clapham")).toBe("pass");
  });

  it("fails when the town tag is present but not in the text", () => {
    expect(loreNameTownGate(LORE_TEXT, "The Red Lion", "Camden")).toBe("town-mismatch");
  });

  it("does not match a foreign locality abbreviation with the same town name", () => {
    expect(
      loreNameTownGate(
        "The Red Lion in York, PA has stood since 1750.",
        "The Red Lion",
        "York",
      ),
    ).toBe("town-mismatch");
  });

  it("does not accept a conflicting qualifier after a UK qualifier", () => {
    expect(
      loreNameTownGate(
        "The Red Lion in York, UK, Germany has stood since 1750.",
        "The Red Lion",
        "York",
      ),
    ).toBe("town-mismatch");
  });

  it("does not bind an unrelated town mention to the venue", () => {
    expect(
      loreNameTownGate(
        "The Red Lion in London was founded by a brewer in Clapham.",
        "The Red Lion",
        "Clapham",
      ),
    ).toBe("town-mismatch");
  });

  it("does not accept a foreign qualifier after a later expected locality", () => {
    expect(
      loreNameTownGate(
        "The Red Lion in York has been operating in York, Pennsylvania since 1750.",
        "The Red Lion",
        "York",
      ),
    ).toBe("town-mismatch");
  });

  it("does not accept a later foreign branch locality", () => {
    expect(
      loreNameTownGate(
        "The Red Lion in York. The Red Lion has a branch in Pennsylvania.",
        "The Red Lion",
        "York",
      ),
    ).toBe("town-mismatch");
  });
});

describe("parseOverlayRow", () => {
  it("stores a concatenated https observation but serving drops it from CTAs", () => {
    const parsed = parseOverlayRow(
      row({
        website: "https://theimperialpub.com, https://imperialarmschislehurst.co.uk",
        menuUrl: null,
        matchedLore: null,
      }),
    );
    expect(parsed.website?.startsWith("https://")).toBe(true);
    expect(parsePublicOverlay(parsed)?.website).toBeNull();
  });

  it("fails loud when cited lore has no confirmed name and town match", () => {
    expect(() =>
      parseOverlayRow(
        row({
          name: "The Other Lion",
          matchedLore: {
            text: LORE_TEXT,
            citations: ["https://history.example/red-lion-clapham"],
          },
        }),
      ),
    ).toThrow(HarvestFoldError);
    expect(() =>
      parseOverlayRow(
        row({
          town: null,
          matchedLore: {
            text: LORE_TEXT,
            citations: ["https://history.example/red-lion-clapham"],
          },
        }),
      ),
    ).toThrow(HarvestFoldError);
  });

  it("fails loud when a social observation is present", () => {
    expect(() => parseOverlayRow(row({ social: "https://instagram.com/redlion" }))).toThrow(
      HarvestFoldError,
    );
    expect(() =>
      parseOverlayRow(row({ socials: [{ handle: "@redlion" }] })),
    ).toThrow(HarvestFoldError);
  });
});

describe("canonicalOsmId / overlayLookupKeys", () => {
  it("maps OSM type/id, short ref, and salted venue ids onto one identity", () => {
    expect(canonicalOsmId("node/123")).toBe("node/123");
    expect(canonicalOsmId("n123")).toBe("node/123");
    expect(canonicalOsmId("venue-uk-n123")).toBe("node/123");
    expect(canonicalOsmId("venue-osm-w99")).toBe("way/99");
    expect(canonicalOsmId("venue-7l4pei")).toBeNull();
  });

  it("never uses the pub name as a lookup key", () => {
    const keys = overlayLookupKeys("node/123");
    expect(keys).toEqual(
      expect.arrayContaining(["node/123", "n123", "venue-uk-n123", "venue-osm-n123"]),
    );
    expect(keys.some((key) => /red lion/i.test(key))).toBe(false);
  });
});

describe("fold-stats reconciliation", () => {
  const markdown = `# Fold-ready harvest stats

| Field | Rows | Share of 38484 pubs |
|---|---:|---:|
| Overlay row (any usable field) | 2 | 42.7% |
| https website | 2 | 39.2% |
| https menu URL | 1 | 8.2% |
| Matched lore | 1 | 14.2% |
| Social | 0 | 0.0% |
`;

  it("fails loud when folded counts disagree with fold-stats.md", () => {
    const rows = parseOverlayJsonl(
      `${JSON.stringify(row())}\n${JSON.stringify(
        row({
          osmId: "node/456",
          menuUrl: null,
          matchedLore: null,
          sources: ["https://redlion.example/"],
        }),
      )}\n`,
    );
    expect(summariseOverlay(rows)).toEqual({
      overlayRows: 2,
      httpsWebsite: 2,
      httpsMenuUrl: 1,
      matchedLore: 1,
      social: 0,
    });
    expect(() =>
      reconcileFoldStats(summariseOverlay(rows), parseFoldStatsMarkdown(markdown)),
    ).not.toThrow();
    expect(() =>
      reconcileFoldStats(
        { overlayRows: 1, httpsWebsite: 2, httpsMenuUrl: 1, matchedLore: 1, social: 0 },
        parseFoldStatsMarkdown(markdown),
      ),
    ).toThrow(HarvestFoldError);
  });

  it("counts one accepted lore row per OSM id", () => {
    const rows = overlayRowsFromHarvestRecords([
      {
        osmId: "node/123",
        name: "The Red Lion",
        town: "Clapham",
        observations: [
          {
            kind: "history",
            value: LORE_TEXT,
            sourceUrl: "https://history.example/red-lion-clapham",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
          {
            kind: "history",
            value: "The Red Lion in Clapham was rebuilt in 1900.",
            sourceUrl: "https://history.example/red-lion-rebuilt",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
        ],
      },
    ]);

    expect(summariseOverlay(rows)).toMatchObject({
      overlayRows: 1,
      matchedLore: 1,
    });
  });
});

describe("heritageFactFromOverlay / public overlay", () => {
  it("emits source web with the first https citation", () => {
    const fact = heritageFactFromOverlay(parseOverlayRow(row()));
    expect(fact).toEqual({
      source: "web",
      fact: LORE_TEXT,
      sourceRef: "https://history.example/red-lion-clapham",
    });
  });

  it("drops lore from a public overlay when the citation is missing", () => {
    expect(parsePublicOverlay({ website: "https://ok.example/", lore: { fact: LORE_TEXT, source: "web" } })?.lore).toBeNull();
    expect(parsePublicOverlay({ lore: { fact: LORE_TEXT, source: "web", sourceRef: "http://insecure.example/" } })?.lore).toBeNull();
  });

  it("drops lore that loses its stored name and town proof", () => {
    const parsed = parseOverlayRow(row());
    expect(
      heritageFactFromOverlay({ ...parsed, loreName: undefined, loreTown: undefined }),
    ).toBeNull();
  });

  it("folds completed harvest observations into gated overlay rows", () => {
    const rows = overlayRowsFromHarvestRecords([
      {
        osmId: "node/123",
        name: "The Red Lion",
        town: "Clapham",
        observations: [
          {
            kind: "website",
            value: "https://redlion.example/",
            sourceUrl: "https://redlion.example/",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
          {
            kind: "menu",
            value: "https://redlion.example/menu",
            sourceUrl: "https://redlion.example/menu",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
          {
            kind: "history",
            value: LORE_TEXT,
            sourceUrl: "https://history.example/red-lion-clapham",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
          {
            kind: "social",
            value: "https://instagram.com/redlion",
            sourceUrl: "https://instagram.com/redlion",
            fetchedAt: "2026-08-28T00:00:00.000Z",
          },
        ],
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      osmId: "node/123",
      website: "https://redlion.example/",
      menuUrl: "https://redlion.example/menu",
      matchedLore: { text: LORE_TEXT },
    });
    expect(defined(rows[0]).matchedLore?.citations).toEqual([
      "https://history.example/red-lion-clapham",
    ]);
  });

  it("fails loud on duplicate OSM overlay rows", () => {
    expect(() =>
      parseOverlayJsonl(`${JSON.stringify(row())}\n${JSON.stringify(row({ website: "https://other.example/" }))}`),
    ).toThrow(HarvestFoldError);
  });
});

describe("harvest overlay payload boundary", () => {
  it("keeps harvest fields out of slim pins and UK base payloads", () => {
    const pin = slimVenueToPin({
      id: "venue-uk-n123",
      name: "The Red Lion",
      lat: 51.1,
      lng: -0.1,
      cheapestPrice: null,
      borough: "Clapham",
      website: "https://redlion.example/",
      menuUrl: "https://redlion.example/menu",
      matchedLore: {
        fact: LORE_TEXT,
        source: "web",
        sourceRef: "https://history.example/red-lion-clapham",
      },
    } as never);
    const base = parseUkBaseShard({
      version: 1,
      cell: "51.00_-0.25",
      pubs: [["n123", "The Red Lion", "Clapham", 51.1, -0.1, ""]],
    });

    expect(pin.website).toBe("");
    expect(pin.menuUrl).toBeUndefined();
    expect(base[0]).not.toHaveProperty("website");
    expect(base[0]).not.toHaveProperty("matchedLore");
  });
});

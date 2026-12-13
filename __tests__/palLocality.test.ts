import { describe, expect, it } from "vitest";

import {
  PAL_DISTANCE_UNKNOWN,
  palLocalityLine,
  palWalkLabel,
  resolvePalLocality,
} from "@/lib/palLocality";
import type { RememberedArea } from "@/lib/nightPatches";

const REMEMBERED_SOHO: RememberedArea = { kind: "patch", id: "soho" };

describe("resolvePalLocality", () => {
  it("lets an area named in the query beat the remembered area", () => {
    const locality = resolvePalLocality("cheap pints in Brixton tonight", REMEMBERED_SOHO);
    expect(locality).toEqual({
      scope: "query",
      area: { kind: "night-patch", id: "brixton" },
      label: "Brixton",
      grounded: true,
    });
  });

  it("falls back to the remembered area when the query names none", () => {
    const locality = resolvePalLocality("somewhere cheap and quiet", REMEMBERED_SOHO);
    expect(locality).toEqual({
      scope: "remembered",
      area: { kind: "night-patch", id: "soho" },
      label: "Soho",
      grounded: true,
    });
  });

  it("becomes an honest London-wide scope with no context at all", () => {
    const locality = resolvePalLocality("cheap and lively", null);
    expect(locality).toEqual({ scope: "london-wide", area: null, label: "London", grounded: false });
  });

  it("recognises a borough the taxonomy knows, patches taking precedence", () => {
    expect(resolvePalLocality("pubs in Lambeth", null).area).toEqual({ kind: "borough", name: "Lambeth" });
    // Brixton (patch) is checked before Lambeth (borough) when both appear.
    expect(resolvePalLocality("Brixton in Lambeth", null).area).toEqual({ kind: "night-patch", id: "brixton" });
  });

  it.each(["Bank", "Liverpool Street", "Covent Garden", "Big Ben", "London Eye"])
    ("places %s when it is named in a query", (place) => {
      const locality = resolvePalLocality(`pubs near ${place}`, REMEMBERED_SOHO);
      expect(locality.scope).toBe("query");
      expect(locality.label).toBe(place);
      expect(locality.grounded).toBe(true);
    });

  it("grounds an exact London Night Area alias without swallowing a station query", () => {
    const angelArea = resolvePalLocality("Somewhere to work with wifi in Angel", null, ["find_desk"], 5);
    expect(angelArea).toMatchObject({
      scope: "query",
      area: { kind: "night-patch", id: "islington" },
      label: "Islington",
      grounded: true,
    });
    expect(palLocalityLine(angelArea)).not.toMatch(/couldn't place/i);

    const angelStation = resolvePalLocality("Somewhere to work near Angel station", null, ["find_desk"], 5);
    expect(angelStation).toMatchObject({ scope: "london-wide", grounded: false, unplaced: "Angel" });
  });

  it("matches lower-case place names and does not mistake a longer unknown place for one", () => {
    expect(resolvePalLocality("pubs near liverpool street tonight", null).label).toBe("Liverpool Street");
    expect(resolvePalLocality("pubs near Bank Holiday Village", null).unplaced).toBe("Bank Holiday Village");
  });

  it.each(["Plan a crawl near Bank", "Plan a crawl in Greenwich near Greenwich station"])
    ("keeps an honest distance fallback for %s", (query) => {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality.grounded).toBe(false);
      expect(locality.scope).toBe("london-wide");
      expect(palLocalityLine(locality)).toContain("aren't ranked by distance");
    });

  it("requires geographic search tools before grounding a place", () => {
    for (const tools of [["propose_plan"], ["search_venues", "propose_plan"], []]) {
      expect(resolvePalLocality("pubs near Bank", REMEMBERED_SOHO, tools).grounded).toBe(false);
    }
    expect(resolvePalLocality("pubs near Bank", null, ["search_venues"]))
      .toMatchObject({ grounded: true, label: "Bank", area: null });
  });

  it.each([
    "What are the opening hours of The Old Bank near Bank?",
    "What are the opening times of The Old Bank near Bank?",
    "What are the closing hours of The Old Bank near Bank?",
    "What are the closing times of The Old Bank near Bank?",
  ])("does not claim geographic filtering for a named pub's hours: %s", (query) => {
    for (const tools of [undefined, ["search_venues"]]) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO, tools);
      expect(locality).toMatchObject({ scope: "london-wide", grounded: false, area: null });
    }
  });

  it("ignores a remembered area the taxonomy no longer knows", () => {
    const locality = resolvePalLocality("quiet pint", { kind: "patch", id: "not-a-real-patch" });
    expect(locality.scope).toBe("london-wide");
  });
});

describe("palLocalityLine", () => {
  it("names the area for a grounded answer and never calls London-wide local", () => {
    expect(palLocalityLine(resolvePalLocality("in Brixton", null))).toContain("Brixton");
    const wide = palLocalityLine(resolvePalLocality("cheap", null));
    expect(wide).toContain("Across London");
    expect(wide).toMatch(/(?:not|n't) ranked by distance/i);
    expect(wide).not.toMatch(/near you|nearby|local/i);
  });
});

describe("palWalkLabel — honest distance", () => {
  it("labels a real walk time and never fabricates a missing one", () => {
    expect(palWalkLabel(7)).toBe("about 7 min on foot");
    expect(palWalkLabel(0)).toBe("about 0 min on foot");
    expect(palWalkLabel(null)).toBeNull();
    expect(palWalkLabel(undefined)).toBeNull();
    expect(palWalkLabel(Number.NaN)).toBeNull();
    expect(PAL_DISTANCE_UNKNOWN).toMatch(/not sourced/i);
  });
});

describe("a place the taxonomy cannot place", () => {
  it("is named in the London-wide line instead of claiming no area was given", () => {
    const locality = resolvePalLocality("Two cheap pubs in Fictionham for a quiet pint", null);
    expect(locality.scope).toBe("london-wide");
    expect(locality.unplaced).toBe("Fictionham");
    const line = palLocalityLine(locality);
    expect(line).toContain("Fictionham");
    expect(line).toMatch(/couldn't place/i);
    expect(line).toMatch(/(?:not|n't) ranked by distance/i);
    expect(line).not.toMatch(/no area set/i);
  });

  it("keeps a multi-word name whole and stops at the next plain word", () => {
    expect(resolvePalLocality("pints near Fox and Castle tonight", null).unplaced).toBe(
      "Fox and Castle",
    );
  });

  it("never mistakes a lower-case phrase for a place", () => {
    expect(resolvePalLocality("something in the cheapest bracket", null).unplaced).toBeUndefined();
    expect(palLocalityLine(resolvePalLocality("cheap and lively", null))).toContain("No area set");
  });

  it("never says it could not place London itself", () => {
    const locality = resolvePalLocality("cheap pints in London tonight", null);
    expect(locality.scope).toBe("london-wide");
    expect(locality.unplaced).toBeUndefined();
    expect(palLocalityLine(locality)).not.toMatch(/couldn't place/i);
    for (const query of ["cheap pints in Central London", "quiet pubs in East London"]) {
      const wide = resolvePalLocality(query, null);
      expect(wide.unplaced, query).toBeUndefined();
      expect(palLocalityLine(wide), query).toBe("Across London, as you asked, not ranked by distance.");
    }
  });

  it("never reads a brewery or owner after \"by\" as a place", () => {
    for (const query of ["cheap pubs run by Young's", "pubs owned by Sam Smith's"]) {
      const wide = resolvePalLocality(query, null);
      expect(wide.unplaced, query).toBeUndefined();
      expect(palLocalityLine(wide), query).not.toMatch(/couldn't place/i);
    }
  });

  it("never says it could not place another known city, and claims no London scope for it", () => {
    for (const query of ["Find four pubs in Oxford", "pubs in Manchester", "Plan a pub crawl in Oxford"]) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality, query).toMatchObject({ scope: "london-wide", grounded: false });
      expect(locality.unplaced, query).toBeUndefined();
      expect(locality.askedLondon, query).toBeUndefined();
    }
    expect(resolvePalLocality("pubs in Fictionham and Oxford", null).unplaced).toBe("Fictionham and Oxford");
  });

  it.each(["pubs near Oxford Circus and in Bristol", "pubs in Brixton and in Bristol", "pubs in London and in Bristol"])(
    "prioritizes the other-city limitation for %s", (query) => {
      for (const tools of [["search_venues"], ["propose_plan"], ["search_venues", "propose_plan"]]) {
        expect(resolvePalLocality(query, REMEMBERED_SOHO, tools, 0)).toEqual({
          scope: "london-wide", area: null, label: "London", grounded: false,
        });
      }
    },
  );

  it("preserves the original locality when cards are returned for a London venue", () => {
    expect(resolvePalLocality("Find pubs near The Oxford Arms", null, ["search_venues"], 1)).toEqual({
      scope: "london-wide", area: null, label: "London", grounded: false, unplaced: "The Oxford Arms",
    });
  });

  it("keeps unplaced cities when any tool lacks the city guard", () => {
    expect(resolvePalLocality("pub quiz in Oxford", null, ["whats_on"]).unplaced).toBe("Oxford");
    expect(resolvePalLocality("Find four pubs in Oxford", null, ["search_venues"]).unplaced).toBeUndefined();
    expect(resolvePalLocality("Find four pubs in Oxford", null, ["propose_plan"]).unplaced).toBeUndefined();
    for (const tools of [[], ["search_venues", "whats_on"], ["venue_hours"]]) {
      expect(resolvePalLocality("Find four pubs in Oxford", null, tools).unplaced).toBe("Oxford");
    }
  });

  it("does not apply to an area the taxonomy does place", () => {
    expect(resolvePalLocality("pubs in Brixton", null).unplaced).toBeUndefined();
    expect(resolvePalLocality("pubs in Brixton", REMEMBERED_SOHO).unplaced).toBeUndefined();
  });
});

describe("a named place the taxonomy cannot place, with a remembered area", () => {
  it("beats the remembered area instead of inheriting it", () => {
    const locality = resolvePalLocality("pubs in Fictionham", REMEMBERED_SOHO);
    expect(locality.scope).toBe("london-wide");
    expect(locality.area).toBeNull();
    expect(locality.grounded).toBe(false);
    expect(locality.unplaced).toBe("Fictionham");
    expect(palLocalityLine(locality)).toContain("Fictionham");
  });

  it("keeps the remembered area when the phrase names a time, not a place", () => {
    for (const query of [
      "Christmas pub crawl in December",
      "pubs around Christmas",
      "a quiet pint in New Year",
      "cheap pints near Friday night",
      "somewhere open in the Weekend",
      "pubs open around Boxing Day",
      "a pint near Bonfire Night",
      "pubs open around New Years Eve",
      "pubs open around NYE",
    ]) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality.scope, query).toBe("remembered");
      expect(locality.area, query).toEqual({ kind: "night-patch", id: "soho" });
      expect(locality.unplaced, query).toBeUndefined();
      expect(palLocalityLine(locality), query).toBe("Around Soho, the area you last picked.");
    }
  });

  it("keeps the place named before a time word and drops the time", () => {
    for (const query of [
      "pubs near Fictionham Friday night",
      "a pint in Fictionham Saturday",
      "drinks around Fictionham December",
      "pubs near Fictionham New Year",
      "pubs in Fictionham Boxing Day",
      "a pint near Fictionham Bonfire Night",
      "drinks around Fictionham New Year's",
      "pubs near Fictionham New Years Eve",
      "drinks in December near Fictionham",
    ]) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality.scope, query).toBe("london-wide");
      expect(locality.area, query).toBeNull();
      expect(locality.unplaced, query).toBe("Fictionham");
    }
  });

  it("takes a place whose first word also opens a holiday", () => {
    expect(resolvePalLocality("pubs near New Mythton", REMEMBERED_SOHO).unplaced).toBe(
      "New Mythton",
    );
  });

  it("reads 'in London' as London-wide, never the remembered area", () => {
    const locality = resolvePalLocality("cheap pints in London tonight", REMEMBERED_SOHO);
    expect(locality.scope).toBe("london-wide");
    expect(locality.area).toBeNull();
    expect(locality.unplaced).toBeUndefined();
    expect(palLocalityLine(locality)).toBe(
      "Across London, as you asked, not ranked by distance.",
    );
  });

  it("grounds a London-named place the taxonomy knows", () => {
    const locality = resolvePalLocality("pubs near London Bridge", REMEMBERED_SOHO);
    expect(locality.scope).toBe("query");
    expect(locality.area).toBeNull();
    expect(locality.label).toBe("London Bridge");
    expect(locality.grounded).toBe(true);
    expect(resolvePalLocality("pubs in London Bridge", REMEMBERED_SOHO).area)
      .toEqual({ kind: "night-patch", id: "london-bridge" });
  });

  it("reports a London-named place the taxonomy cannot place", () => {
    for (const place of ["London Fiction", "London Myth"]) {
      const locality = resolvePalLocality(`pubs near ${place}`, REMEMBERED_SOHO);
      expect(locality.scope, place).toBe("london-wide");
      expect(locality.area, place).toBeNull();
      expect(locality.unplaced, place).toBe(place);
    }
  });

  it("reads a place after a London phrase instead of stopping at London", () => {
    for (const [query, place] of [
      ["pubs in East London near London Fiction", "London Fiction"],
      ["a pint in London near Fictionham", "Fictionham"],
    ] as const) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality.scope, query).toBe("london-wide");
      expect(locality.unplaced, query).toBe(place);
      expect(locality.askedLondon, query).toBeUndefined();
    }
  });

  it("still uses the remembered area when the query names no place", () => {
    const locality = resolvePalLocality("somewhere cheap and quiet", REMEMBERED_SOHO);
    expect(locality.scope).toBe("remembered");
    expect(locality.area).toEqual({ kind: "night-patch", id: "soho" });
  });
});

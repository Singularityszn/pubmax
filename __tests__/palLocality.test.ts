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

  it("becomes an honest London-wide scope with no context at all", () => {
    const locality = resolvePalLocality("cheap and lively", null);
    expect(locality).toEqual({ scope: "london-wide", area: null, label: "London", grounded: false });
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
  it("never says it could not place another known city, and claims no London scope for it", () => {
    for (const query of ["Find four pubs in Oxford", "pubs in Manchester", "Plan a pub crawl in Oxford"]) {
      const locality = resolvePalLocality(query, REMEMBERED_SOHO);
      expect(locality, query).toMatchObject({ scope: "london-wide", grounded: false });
      expect(locality.unplaced, query).toBeUndefined();
      expect(locality.askedLondon, query).toBeUndefined();
    }
    expect(resolvePalLocality("pubs in Fictionham and Oxford", null).unplaced).toBe("Fictionham and Oxford");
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
});

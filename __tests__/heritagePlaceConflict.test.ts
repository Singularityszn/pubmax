import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  heritagePlaceConflict,
  partitionFactsByPlace,
} from "../lib/heritagePlaceConflict.mjs";
import { defined } from "@/__tests__/helpers/defined";

// F06. Heritage facts are keyed by pub NAME, and London has several of nearly
// every name. One key therefore collects facts about several pubs, and the join
// hangs them all on whichever venue the dataset offered first. The Cheshire
// Cheese card was labelled Westminster over a description of a pub at 48
// Crutched Friars in the City of London, a different pub again from Ye Olde
// Cheshire Cheese on Fleet Street.
//
// The rule is quarantine, never merge.

const ROOT = path.join(__dirname, "..");

type Row = {
  name: string;
  slug: string;
  borough: string | null;
  venueId: string | null;
  lat: number | null;
  lng: number | null;
  facts: { fact: string; sourceRef?: string }[];
};

function historicRows(): Row[] {
  return JSON.parse(
    readFileSync(path.join(ROOT, "public/data/historic_pubs.json"), "utf8"),
  ) as Row[];
}

function bySlug(slug: string): Row {
  const found = historicRows().find((r) => r.slug === slug);
  if (!found) throw new Error(`no historic record at slug ${slug}`);
  return found;
}

describe("a fact about another borough is refused", () => {
  it("refuses the Crutched Friars description under a Westminster venue", () => {
    const conflict = heritagePlaceConflict({
      text: "The Cheshire Cheese at 48 Crutched Friars sits beneath the viaduct of Fenchurch Street station in the City of London.",
      venueBorough: "Westminster",
    });
    expect(conflict?.reason).toBe("borough-stated-in-fact");
    expect(conflict?.why).toContain("City of London");
    expect(conflict?.why).toContain("Westminster");
  });
});

describe("similarly named pubs in different areas", () => {
  const FACTS = [
    { fact: "pub in Limehouse, London", sourceRef: "https://en.wikipedia.org/wiki/The_Grapes,_Limehouse" },
    { fact: "pub in Wandsworth, London", sourceRef: "https://en.wikipedia.org/wiki/The_Grapes,_Wandsworth" },
  ];

  it("keeps the fact about this pub and quarantines the one about the other", () => {
    const { published, quarantined } = partitionFactsByPlace(FACTS, "Tower Hamlets");
    expect(published.map((f) => f.fact)).toEqual(["pub in Limehouse, London"]);
    expect(quarantined).toHaveLength(1);
    expect(defined(quarantined[0]).conflict.stated).toBe("Wandsworth");
  });
});

describe("the shipped index keeps the three Cheshire Cheeses apart", () => {
  const crutchedFriars = bySlug("cheshire-cheese");
  const strand = bySlug("the-cheshire-cheese");
  const fleetStreet = bySlug("ye-olde-cheshire-cheese");

  it("gives each one its own identity", () => {
    const ids = [crutchedFriars.venueId, strand.venueId, fleetStreet.venueId];
    expect(new Set(ids).size).toBe(3);
    expect(new Set([crutchedFriars.lat, strand.lat, fleetStreet.lat]).size).toBe(3);
  });
});

describe("no shipped record contradicts its own borough", () => {
  it("every published fact agrees with the venue it was joined to", () => {
    const offences: string[] = [];
    for (const row of historicRows()) {
      for (const fact of row.facts) {
        const conflict = heritagePlaceConflict({
          text: fact.fact,
          sourceRef: fact.sourceRef,
          venueBorough: row.borough,
        });
        if (conflict) offences.push(`${row.name}: ${conflict.why}`);
      }
    }
    expect(offences).toEqual([]);
  });
});

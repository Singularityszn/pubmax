// @vitest-environment jsdom

// THE NHLE LISTING REACHES EVERY LONDON PUB THE JOIN MATCHES, WITH ITS SOURCE
// AND THE DAY IT WAS READ (owner decision, 16 Oct 2026).
//
// scripts/build_heritage_listings.mjs matches Historic England's listed-building
// points to the curated dataset AND to every London OSM pub no curated venue
// owns, keyed by the `venue-uk-<osmRef>` id that pub's base sheet opens under.
// The read day is the registry's heritage_listings stamp (a regenerated pack
// carries `$retrievedAt`); the Lore tab and the base sheet print it beside the
// fact. A pub with no listing in the pack gets nothing, never
// "not listed".

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildListings,
} from "@/scripts/build_heritage_listings.mjs";
import {
  ownedBaseVenues,
} from "@/scripts/lib/heritageBaseVenues.mjs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = process.cwd();

describe("the London base pubs the join reads", () => {
  it("tries an owned base pub's own name under its curated owner, only when the owner's name found nothing", () => {
    const ownedBy = new Map([
      ["w1", "venue-old-bell"],
      ["w2", "venue-george"],
    ]);
    const ownedBase = ownedBaseVenues(
      [
        { osmId: "way/1", amenity: "pub", name: "The Old Bell", lat: 51.5, lng: -0.1 },
        { osmId: "way/2", amenity: "pub", name: "The George", lat: 51.6, lng: -0.2 },
        { osmId: "way/3", amenity: "pub", name: "Unowned", lat: 51.5, lng: -0.1 },
      ],
      { ownedBy },
    );
    expect(ownedBase).toEqual([
      { id: "venue-old-bell", name: "The Old Bell", lat: 51.5, lng: -0.1 },
      { id: "venue-george", name: "The George", lat: 51.6, lng: -0.2 },
    ]);
    const listings = buildListings(
      [
        // A qualifier the matcher refuses, so the owned OSM name is tried.
        { id: "venue-old-bell", name: "The Old Bell Tavern Fleet Street Nightclub", lat: 51.5, lng: -0.1 },
        // Its own name matches, so the owned OSM name never overrides it.
        { id: "venue-george", name: "The George", lat: 51.6, lng: -0.2 },
      ],
      [
        { listEntry: 1064658, name: "THE OLD BELL PUBLIC HOUSE", grade: "II", listDate: null, lat: 51.5, lng: -0.1 },
        { listEntry: 1000001, name: "THE GEORGE PUBLIC HOUSE", grade: "II", listDate: null, lat: 51.6, lng: -0.2 },
      ],
      { ownedBase: [...ownedBase, { id: "venue-george", name: "The Old Bell", lat: 51.5, lng: -0.1 }] },
    );
    expect(listings["venue-old-bell"]?.listEntry).toBe(1064658);
    expect(listings["venue-george"]?.listEntry).toBe(1000001);
  });

  it("puts each listed building under one venue", () => {
    const pack = JSON.parse(readFileSync(join(ROOT, "public/data/heritage_listings.json"), "utf8"));
    const byEntry = new Map<number, string[]>();
    for (const [id, listing] of Object.entries(pack.listings) as Array<[string, { listEntry: number }]>) {
      byEntry.set(listing.listEntry, [...(byEntry.get(listing.listEntry) ?? []), id]);
    }
    const doubled = Object.fromEntries([...byEntry].filter(([, ids]) => ids.length > 1));
    // The Flask, Highgate is one pub the map still draws twice: a curated row
    // and an OpenStreetMap way no curated venue owns. Both are the building.
    expect(doubled).toEqual({ 1379053: ["venue-1cfwlot", "venue-uk-w810341396"] });
    expect(pack.listings["venue-uk-n316951209"]?.listEntry).toBe(1085864);
    expect(pack.listings["venue-uk-n213434643"]?.listEntry).toBe(1204809);
  });

  it("lists each White Bear under its own pub, now the Kennington prices sit in Kennington", () => {
    const pack = JSON.parse(readFileSync(join(ROOT, "public/data/heritage_listings.json"), "utf8"));
    // 57 St John Street, Farringdon EC1M 4AN.
    expect(pack.listings["venue-1dohqsq"]?.listEntry).toBe(1208737);
    // 138 Kennington Park Road, SE11 4DJ (data/postcode_coordinate_corrections.json).
    expect(pack.listings["venue-tsa0sp"]?.listEntry).toBe(1080386);
    expect(pack.listings["venue-7c6oel"]).toBeUndefined();
    // The old id named the Farringdon pin, so a saved reference resolves there.
    const aliases = JSON.parse(readFileSync(join(ROOT, "public/data/venue_id_aliases.json"), "utf8")).aliases;
    expect(aliases["venue-7c6oel"]).toBe("venue-1dohqsq");
  });

  it("gives a matched base pub the official listing under its own id", () => {
    const listings = buildListings(
      [
        { id: "venue-uk-n1", name: "The George", lat: 51.50001, lng: -0.10001 },
        { id: "venue-uk-n2", name: "The Crown", lat: 51.6, lng: -0.2 },
      ],
      [
        { listEntry: 1065000, name: "THE GEORGE PUBLIC HOUSE", grade: "II*", listDate: Date.UTC(1972, 5, 1), lat: 51.5, lng: -0.1 },
        // Far from The Crown: a name alone never makes a listing.
        { listEntry: 1065001, name: "THE CROWN", grade: "II", listDate: null, lat: 51.4, lng: 0.1 },
      ],
    );
    expect(Object.keys(listings)).toEqual(["venue-uk-n1"]);
    expect(listings["venue-uk-n1"]).toMatchObject({
      listEntry: 1065000,
      grade: "II*",
      listedYear: 1972,
      url: "https://historicengland.org.uk/listing/the-list/list-entry/1065000",
    });
  });
});

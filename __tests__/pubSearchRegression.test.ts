import { expect, it } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { buildMapSearchSuggestions } from "@/lib/mapSearchSuggest";
import type { Venue } from "@/lib/venues";
import { canonicalizeDataset } from "@/scripts/lib/venueCanonicalization.mjs";

const curated = {
  id: "curated",
  name: "Red Lion",
  latitude: 51.5,
  longitude: -0.12,
  primaryBorough: "Westminster",
  locality: "Whitehall",
  cheapestPrice: 6,
  latestContributorPrice: null,
} as Venue;

it("moves The Court to Tottenham Court Road and resolves its previous ID", () => {
  const court = {
    pub_name: "The Court",
    address: "W1T 5AA",
    latitude: 51.5125,
    longitude: -0.138939,
    primary_borough: "Westminster",
    boroughs_visible: "Camden|Westminster",
    price_gbp: 6.6,
  };
  const result = canonicalizeDataset([court]);
  const corrected = defined(result.rows[0]);
  expect(corrected).toMatchObject({
    address: "108A Tottenham Court Road, London, W1T 5AA",
    latitude: 51.5229841,
    longitude: -0.1369163,
    primary_borough: "Camden",
    locality: "Fitzrovia",
    price_gbp: 6.6,
  });
  expect(result.aliases).toEqual({
    "venue-1n6ephn": "venue-fxo0mh",
  });
  expect(canonicalizeDataset(result.rows).aliases).toEqual({});
});

it("keeps the curated result and a separate branch when the base layer has a duplicate", () => {
  const result = buildMapSearchSuggestions({
    cityId: "london",
    query: "Red Lion",
    venues: [curated],
    ukBasePubs: [
      { id: "base-duplicate", name: "The Red Lion", address: "48 Parliament Street", lat: 51.5, lng: -0.12, curatedVenueId: "curated", kind: "pub" },
      { id: "base-branch", name: "The Red Lion", address: "23 Crown Passage", lat: 51.51, lng: -0.14, curatedVenueId: "", kind: "pub" },
    ],
    ukBasePubLimit: 1,
    userLocation: null,
    mapCenter: [-0.12, 51.5],
  });
  expect(result.pubs.map(({ id, boroughLabel, priceLabel }) => ({ id, boroughLabel, priceLabel })))
    .toEqual([{ id: "curated", boroughLabel: "Whitehall", priceLabel: "£6.00" }]);
  expect(result.ukBasePubs.map((pub) => pub.id)).toEqual(["base-branch"]);
});

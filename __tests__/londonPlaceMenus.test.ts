import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { parseLondonVenueShard } from "@/lib/londonVenueShards";
import { parseDeskPack } from "@/lib/nearDeskVenues";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { authoritativeBundleRows, isListedMenuRow, parseUkPriceBundleRows,
  ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { REGION_HARVEST_FILES, parseSiteHarvestLedgerText } from "@/lib/siteHarvestLedgerCore";
import { addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";
import { londonMenuPlace, londonMenuMatches } from "@/lib/londonMenuPlaces";

const file = "london_cafe_club_menus_2026_12.jsonl";
const input = parseSiteHarvestLedgerText(readFileSync("data/uk_prices/" + file, "utf8"));

it("offers only reviewed café and club names and keeps the two Urban Social branches distinct", () => {
  expect(londonMenuMatches("pub")).toEqual([]);
  expect(londonMenuMatches("café")).toEqual([]);
  expect(londonMenuMatches("National Liberal Club").map((item) => item.kind)).toEqual(["club"]);
  expect(londonMenuMatches("compTOIR cafe")[0]?.name).toBe("Comptoir Café & Wine");
  const urban = londonMenuMatches("Urban Social");
  expect(urban.map((item) => item.id).sort()).toEqual(["venue-osm-n331880909", "venue-osm-w1086507379"]);
  expect(new Set(urban.map((item) => item.address)).size).toBe(2);
  expect(londonMenuPlace("venue-osm-w217876210")).toBeUndefined();
  expect(londonMenuPlace("venue-uk-w369231406")).toBeUndefined();
  expect(londonMenuPlace("venue-osm-w369231406,venue-osm-n1")).toBeUndefined();
});

it("matches active place IDs, names and kinds without adding price pins", () => {
  const manifest = JSON.parse(readFileSync("public/data/london_venues/manifest.json", "utf8"));
  const folder = "public" + manifest.urlPrefix;
  const venues = readdirSync(folder).filter((f) => f.endsWith(".json")).flatMap((f) =>
    parseLondonVenueShard(JSON.parse(readFileSync(folder + f, "utf8"))));
  const places = venues.filter((place) => londonMenuPlace(place.id));
  const desks = parseDeskPack(JSON.parse(readFileSync("public/data/london_desks/desks.json", "utf8")));
  expect(places.filter((p) => p.kind === "club")).toHaveLength(1);
  expect(places.filter((p) => p.kind === "cafe")).toHaveLength(38);
  const ids = new Set(places.map((p) => p.id));
  expect(new Set(input.map((r) => r.venueId))).toEqual(ids);
  for (const place of places) {
    expect(londonMenuPlace(place.id)).toEqual(place);
    expect(place).not.toHaveProperty("priceGbp");
    if (place.kind === "cafe") expect(desks.venues.find((d) => d.id === place.id)?.name).toBe(place.name);
    expect(londonMenuMatches(place.name).some((r) => r.id === place.id)).toBe(true);
  }
});

it("keeps the tariff conditions and each price in its own menu and outside comparisons", () => {
  expect(REGION_HARVEST_FILES).toContain(file);
  const held: UkPriceBundleRow[] = [];
  addSiteHarvestRows(input, { owners: new Map(), servedRefs: new Set(),
    report: { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 },
    push: (row: UkPriceBundleRow) => held.push(row) });
  const rows = parseUkPriceBundleRows(packUkPriceBundleRows(held));
  expect(rows.length).toBeGreaterThan(3000);
  expect(rows).toHaveLength(input.length);
  expect(rows.every((row) => row.name === londonMenuPlace(row.venueId)?.name && isListedMenuRow(row))).toBe(true);
  expect(new Set(rows.map(ukPriceBundleCollectKey)).size).toBe(input.length);
  expect(authoritativeBundleRows(rows)).toEqual([]);
  expect(currentBaseListedPint(rows)).toBeNull();
  const lychee = rows.filter((row) => row.venueId === "venue-osm-n13462905166" && row.drinkLabel?.includes("Lychee"));
  expect(lychee).toHaveLength(3);
  expect(lychee.every((r) => r.restaurantSection?.includes("Seasonal Lychee") &&
    r.restaurantTerms?.includes("No dine-in rate confirmed"))).toBe(true);
  const club = rows.filter((row) => row.venueId === "venue-osm-w369231406");
  expect(club).toHaveLength(195);
  expect(club.every((row) => row.restaurantTerms?.includes("Admission and tariff eligibility unconfirmed"))).toBe(true);
});

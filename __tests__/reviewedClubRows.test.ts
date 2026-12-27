import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { musicHall, oculist, reviewedClubs, roxy } from "@/lib/ukBaseClubs";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { searchUkNationalPubs } from "@/lib/ukNationalPubSearch.server";
import { readPintCard } from "@/lib/pintShare.server";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import { clubMenuMatch, reviewedClubRows } from "../scripts/lib/reviewedClubRows";

const venues = JSON.parse(readFileSync("data/osm/uk/uk_osm_venues_drink.json", "utf8")).venues as Record<string, unknown>[];
const sources = venues.filter((row) => reviewedClubs.some((club) => club.osmId === row.osmId));

it("selects only the three reviewed nightclub objects and stops if the evidence changes", () => {
  expect(reviewedClubRows(venues, [], new Set()).map((row) => row.osmId)).toEqual([musicHall.osmId, oculist.osmId, roxy.osmId]);
  for (const change of [
    { kind: "bar" }, { amenity: "social_club" }, { name: "Different club" }, { postcode: "BN1 1AN" },
    { operator: "Different operator" }, { address: "2 Boyces Street" }, { website: "https://example.org/" },
    { lat: 50.8222527 },
  ]) {
    const altered = sources.map((row) => row.osmId === musicHall.osmId ? { ...row, ...change } : row);
    expect(() => reviewedClubRows(altered, [], new Set())).toThrow(/Brighton Music Hall/);
  }
  expect(() => reviewedClubRows(sources.slice(1), [], new Set())).toThrow();
  expect(() => reviewedClubRows([...sources, ...sources], [], new Set())).toThrow();
});

it("matches only the reviewed club, source and coordinates on a menu import", () => {
  const source = sources.find((item) => item.osmId === roxy.osmId)!;
  const row = {
    venueId: roxy.id, osmId: roxy.osmId, name: roxy.name, sourceUrl: roxy.menu, menuOnly: true,
    postcode: roxy.postcode, lat: 51.51662, lng: -0.13307,
  };
  expect(clubMenuMatch(row, source)).toBe(true);
  for (const change of [
    { lat: 51.5167 }, { lng: -0.133 }, { venueId: "venue-uk-w244772119" }, { osmId: musicHall.osmId },
    { postcode: "W1T 1HL" }, { menuOnly: false }, { venueId: oculist.id }, { sourceUrl: musicHall.menu },
  ]) expect(clubMenuMatch({ ...row, ...change }, source)).toBe(false);
  expect(clubMenuMatch(row, { ...source, website: null })).toBe(false);
  expect(clubMenuMatch({ sourceUrl: roxy.menu }, {})).toBe(false);
  expect(clubMenuMatch({ osmId: roxy.osmId }, {})).toBe(false);
  expect(clubMenuMatch({ venueId: "venue-uk-w244772119" }, {})).toBeNull();
});

it("rejects another pin, owner, alias or retired id for the same venue", () => {
  const duplicate = { id: "venue-new", name: oculist.name, lat: oculist.lat, lng: oculist.lng };
  expect(() => reviewedClubRows(sources, [duplicate], new Set())).toThrow(/Oculist/);
  for (const key of [oculist.id, oculist.osmId]) {
    expect(() => reviewedClubRows(sources, [], new Set([key]))).toThrow(/Oculist/);
  }
});

it("makes clubs discoverable by name on the national map only", () => {
  for (const { id, name } of reviewedClubs) {
    expect(searchUkNationalPubs(name).hits.map((pub) => pub.id)).not.toContain(id);
    const result = searchUkNationalPubs(name, 8, undefined, true, "map");
    expect(result.hits[0]).toMatchObject({ id, name });
    expect(searchUkNationalPubs(name, 8, new Set([id.slice(9)]), true, "map").hits.map((pub) => pub.id)).not.toContain(id);
  }
});

it("serves all 40 drinks without a pint pin, and no ordinary menu for Oculist", async () => {
  const hall = await readHarvestOverlayPrices(musicHall.id, [
    { field: "Pravha", priceGbp: 1.99, approvedAt: "2026-12-27T08:00:00Z" },
  ]);
  expect(hall.listedPrice).toBeUndefined();
  expect(hall.drinkMenu).toHaveLength(40);
  expect(hall.drinkMenu?.some((row) => row.priceGbp === 1.99)).toBe(false);
  expect(hall.drinkMenu?.every((row) => row.provenance.menuOnly)).toBe(true);
  expect(hall.drinkMenu?.filter((row) => row.servingSize === "Pint")).toHaveLength(5);
  expect(hall.drinkMenu?.filter((row) => row.servingSize === "4 pint pitcher")).toHaveLength(5);
  const other = await readHarvestOverlayPrices(oculist.id, []);
  expect(other.listedPrice).toBeUndefined();
  expect(other.drinkMenu).toBeUndefined();
});

it("shows The Roxy's 62 servings only on its own menu", async () => {
  const { listedPrice, drinkMenu } = await readHarvestOverlayPrices(roxy.id, []);
  expect(listedPrice).toBeUndefined();
  expect(drinkMenu).toHaveLength(62);
  expect(drinkMenu?.every((row) => row.provenance.menuOnly)).toBe(true);
  expect(drinkMenu?.filter((row) => row.servingSize === "Pint")).toHaveLength(3);
  expect(drinkMenu?.filter((row) => row.servingSize === "Half pint")).toHaveLength(3);
  expect(drinkMenu?.some((row) => row.name === "Guinness" && row.priceGbp === 7.6 && row.servingSize === "Pint")).toBe(true);
  expect(drinkMenu?.some((row) => row.name === "Guinness" && row.priceGbp === 5.7 && row.servingSize === "Half pint")).toBe(true);
  expect(await readPintCard(roxy.id)).toEqual({ venue: null, priceGbp: null, failed: false });
});

it("keeps the club off pint share cards even with a direct link", async () => {
  expect(await readPintCard(musicHall.id)).toEqual({ venue: null, priceGbp: null, failed: false });
});

it("keeps each club on its own live map object, separate from its nearest pub", async () => {
  for (const { id, name, address } of reviewedClubs) {
    expect(await lookupUkBasePub(id)).toMatchObject({ status: "ready", pub: { id, name, kind: "club", address, curatedVenueId: "" } });
    expect((await resolveWritableVenueId(id, { pubsOnly: true })).ok).toBe(false);
  }
  for (const [id, name] of [["venue-uk-n4886571920", "The East Wing"], ["venue-uk-n416683903", "The Bright Helm"], ["venue-uk-w244772119", "Black Horse"]] as const) {
    const result = await lookupUkBasePub(id);
    expect(result).toMatchObject({ status: "ready", pub: { id, name } });
    if (result.status === "ready") expect(result.pub.kind).not.toBe("club");
  }
});

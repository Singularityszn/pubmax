import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { isClubMenuPrice, musicHall, oculist, reviewedClubs, roxy } from "@/lib/ukBaseClubs";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { searchUkNationalPubs } from "@/lib/ukNationalPubSearch.server";
import { readPintCard } from "@/lib/pintShare.server";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import { clubMenuMatch, reviewedClubRows } from "../scripts/lib/reviewedClubRows";

const venues = JSON.parse(readFileSync("data/osm/uk/uk_osm_venues_drink.json", "utf8")).venues as Record<string, unknown>[];
const sources = venues.filter((row) => reviewedClubs.some((club) => club.osmId === row.osmId));

it("keeps the nine Popworld menus and Rosies on their own branch and document date", async () => {
  const prices = [
    ["venue-uk-w32005713", "Popworld Birmingham", 9],
    ["venue-uk-w120290879", "Popworld Milton Keynes", 8.5],
    ["venue-uk-n253847604", "Popworld Guildford", 9],
    ["venue-uk-w118215170", "Popworld Sheffield", 8.5],
    ["venue-uk-w120680604", "Popworld Norwich", 8.5],
    ["venue-uk-n5562950662", "Rosies Birmingham", 7.5],
    ["venue-uk-w168803972", "Popworld Southampton", 8.5],
    ["venue-uk-n6535979845", "Popworld Cardiff", 9],
    ["venue-uk-n13860435210", "Popworld Leeds", 8.5],
    ["venue-uk-n6584073300", "Popworld Wigan", 8.5],
  ] as const;
  for (const [id, name, amount] of prices) {
    const club = reviewedClubs.find((entry) => entry.id === id);
    expect(club, name).toMatchObject({ name, documentDate: "2025-01-13" });
    if (!club || !("menu" in club)) throw new Error(name);
    const byPostcode = searchUkNationalPubs(club.postcode, 20, undefined, true, "map");
    expect(byPostcode.hits.map((hit) => hit.id)).toContain(id);
    const { listedPrice, drinkMenu } = await readHarvestOverlayPrices(id, []);
    const rosies = name === "Rosies Birmingham";
    expect(listedPrice).toBeUndefined();
    expect(drinkMenu).toHaveLength(rosies ? 16 : 34);
    expect(drinkMenu?.every((row) => row.provenance.menuOnly && row.provenance.sourceUrl === club.menu &&
      row.provenance.observedAt === "2025-01-13")).toBe(true);
    const item = drinkMenu?.find((row) => row.name.toUpperCase() === "GODFATHER" && row.servingSize !== "Sharer");
    expect(item).toMatchObject({ category: "cocktail", priceGbp: amount });
    if (rosies) {
      expect(drinkMenu?.find((row) => row.name === "Godfather" && row.servingSize === "Sharer")?.priceGbp).toBe(17);
    } else {
      expect(drinkMenu?.find((row) => row.name === "BABY GUINNESS")).toMatchObject({ category: "shot", servingSize: "Shooter" });
      expect(drinkMenu?.filter((row) => row.category === "alcohol-free")).toHaveLength(2);
      expect(new Set(drinkMenu?.filter((row) => row.servingSize === "Partini").map((row) => row.name)).size).toBe(2);
    }
  }
});

it("matches Lucky Voice to Holborn only while the raw map gaps and coordinates agree", () => {
  const id = "venue-uk-n9712566017";
  const osmId = "node/9712566017";
  const snapshot = sources.find((v) => v.osmId === osmId);
  expect(snapshot).toMatchObject({ name: "Lucky Voice", address: null, website: null, postcode: null });
  const [branch] = reviewedClubRows(venues, [], new Set()).filter((v) => v.osmId === osmId);
  expect(branch).toMatchObject({ name: "Lucky Voice Holborn", address: "84, Chancery Lane, London, WC2A 1DL" });
  const row = {
    venueId: id, osmId, name: "Lucky Voice Holborn", postcode: "WC2A 1DL", lat: 51.51583, lng: -0.11201,
    menuOnly: true, sourceUrl: "https://www.luckyvoice.com/documents/6a0acdc819f14aa256a053a4",
  };
  expect(clubMenuMatch(row, snapshot!)).toBe(true);
  for (const change of [
    { name: "Lucky Voice Soho" }, { postcode: "WC2A 1DL" }, { address: "84 Chancery Lane" },
    { website: "https://www.luckyvoice.com/bars/islington" }, { lat: 51.5159 },
  ]) expect(clubMenuMatch(row, { ...snapshot, ...change })).toBe(false);
  expect(clubMenuMatch({ ...row, osmId: "node/331880875" }, snapshot!)).toBe(false);
  expect(clubMenuMatch({ ...row, postcode: "N1 1XS" }, snapshot!)).toBe(false);
  expect(searchUkNationalPubs("WC2A 1DL", 8, undefined, true, "map").hits.map((hit) => hit.id)).toContain(id);
});

it("keeps Holborn sharing, mixer and single drink totals distinct on the club menu", async () => {
  const { drinkMenu, listedPrice } = await readHarvestOverlayPrices("venue-uk-n9712566017", []);
  expect(listedPrice).toBeUndefined();
  expect(drinkMenu).toHaveLength(237);
  expect(drinkMenu?.every((v) => v.provenance.menuOnly && v.provenance.observedAt === "2026-05-14")).toBe(true);
  expect(drinkMenu?.filter((v) => v.servingSize === "6 shots")).toHaveLength(20);
  expect(drinkMenu?.filter((v) => v.servingSize === "Bucket (8)")).toHaveLength(13);
  expect(drinkMenu?.filter((v) => v.servingSize === "Mixer")).toHaveLength(4);
  expect(drinkMenu).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Modelo", servingSize: "330ml", priceGbp: 6.3 }),
    expect.objectContaining({ name: "Modelo", servingSize: "Bucket (8)", priceGbp: 45 }),
    expect.objectContaining({ name: "Belvedere 10", servingSize: "Bottle", priceGbp: 590 }),
    expect.objectContaining({ name: "Red Bull, Sugarfree & Flavours", servingSize: "Mixer", priceGbp: 3 }),
    expect.objectContaining({ name: "Red Bull, Sugarfree & Flavours", servingSize: "Not stated", priceGbp: 4.5 }),
    expect.objectContaining({ name: "Soda Pop", category: "alcohol-free", priceGbp: 9.95 }),
  ]));
});

it("checks Out Out against the map source before using the operator street number", () => {
  const id = "way/1206221413";
  const found = reviewedClubRows(sources, [], new Set()).find((row) => row.osmId === id);
  expect(found).toMatchObject({ name: "Out Out Ibiza", address: "11 The Parade, Plymouth, PL1 2JL" });
  const changed = sources.map((v) => v.osmId === id ? { ...v, address: "12 The Parade, Plymouth, PL1 2JL" } : v);
  expect(() => reviewedClubRows(changed, [], new Set())).toThrow(/Out Out Ibiza/);
});

it("keeps each nightclub menu on its own page and out of the pub prices", async () => {
  for (const [id, drink, amount, size] of [
    ["venue-uk-w279397331", "CRISTAL", 350, "Bottle"],
    ["venue-uk-n2396355960", "Lychee Martini", 14, "Not stated"],
    ["venue-uk-n6408554943", "Whispering Angel", 60, "Bottle"],
    ["venue-uk-w1209423102", "Sonny's Sidecar", 15, "Not stated"],
  ] as const) {
    const venue = reviewedClubs.find((club) => club.id === id);
    if (!venue || !("menu" in venue)) throw new Error(id);
    const { listedPrice, drinkMenu } = await readHarvestOverlayPrices(id, []);
    expect(listedPrice).toBeUndefined();
    expect(drinkMenu?.every((item) => item.provenance.menuOnly && item.provenance.sourceUrl === venue.menu)).toBe(true);
    expect(drinkMenu?.find((item) => item.name === drink && item.servingSize === size)?.priceGbp).toBe(amount);
    expect(searchUkNationalPubs(venue.postcode, 20, undefined, true, "map").hits.some((v) => v.id === id)).toBe(true);
  }
});

it("rejects another branch, a changed address and incorrect servings on the four online menus", () => {
  for (const [id, label, category, size] of [
    ["venue-uk-w279397331", "CÎROC MAGNUM", "vodka", "Magnum with two mixer carafes"],
    ["venue-uk-n2396355960", "Virgin Colada", "alcohol-free", "Not stated"],
    ["venue-uk-n6408554943", "Jäger Bomb x 3", "shot", "3 shots"],
    ["venue-uk-w1209423102", "The Macallan Double Cask 12 Year Old", "whisky", "25ml"],
  ] as const) {
    const club = reviewedClubs.find((item) => item.id === id);
    if (!club || !("menu" in club)) throw new Error(id);
    const snapshot = sources.find((item) => item.osmId === club.osmId);
    if (!snapshot) throw new Error(club.osmId);
    const row = {
      venueId: id, osmId: club.osmId, name: club.name, postcode: club.postcode,
      lat: Number(club.lat.toFixed(5)), lng: Number(club.lng.toFixed(5)),
      publisher: club.publisher, sourceUrl: club.menu, lane: "site-harvest", menuOnly: true,
      observedAt: club.checkedAt, drinkLabel: label, servingSize: size, category,
    };
    expect(clubMenuMatch(row, snapshot)).toBe(true);
    expect(clubMenuMatch(row, { ...snapshot, address: "Another building" })).toBe(false);
    expect(isClubMenuPrice(row)).toBe(true);
    for (const changed of [
      { venueId: "venue-uk-n632694398" }, { menuOnly: false }, { sourceUrl: musicHall.menu },
      { servingSize: "Pint" }, { priceColumn: 1 }, { observedAt: "2025-12-27" },
    ]) expect(isClubMenuPrice({ ...row, ...changed })).toBe(false);
  }
});

it("selects only the reviewed nightclub objects and stops if the evidence changes", () => {
  expect(reviewedClubRows(venues, [], new Set()).map((row) => row.osmId)).toEqual([
    musicHall.osmId, oculist.osmId, roxy.osmId,
    "way/32005713", "way/120290879", "node/253847604", "way/118215170", "way/120680604",
    "node/5562950662", "way/168803972", "node/6535979845", "node/13860435210", "node/6584073300", "node/9712566017",
    "way/566220179", "node/5832926287",
    "node/5318342497", "node/9209792498", "node/11068119080",
    "node/6871293504", "way/1206221413",
    "way/279397331", "node/2396355960", "node/6408554943", "way/1209423102",
    "way/1247828048", "way/1041627288", "node/159280620", "way/145609322", "node/59740821",
  ]);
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

it("uses the original map identity before showing a branch name", () => {
  const birmingham = sources.find((row) => row.osmId === "way/32005713")!;
  const changed = sources.map((row) => row === birmingham ? { ...row, operator: null } : row);
  expect(() => reviewedClubRows(changed, [], new Set())).toThrow(/Popworld Birmingham/);
  const otherOwner = { id: "venue-broad-street", name: "Pop World", lat: 52.47712, lng: -1.91226 };
  expect(() => reviewedClubRows(sources, [otherOwner], new Set())).toThrow(/Popworld Birmingham/);
  const matches = searchUkNationalPubs("Pop World Birmingham", 8, undefined, true, "map");
  expect(matches.hits[0]).toMatchObject({ id: "venue-uk-w32005713", name: "Popworld Birmingham" });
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

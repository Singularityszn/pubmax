import { isCurrentVenueRow, isLivePintPriceRow } from "@/lib/priceRowEligibility.mjs";
import { cleanVenueName } from "@/lib/curatedVenueName.mjs";
import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { NEAR_NAME_OWNER_RADIUS_M, nearNameOwnerIndex, outerLondonOwnerForPub } from "@/lib/outerLondonOwnership.mjs";
import { mergeOsmTwins } from "@/scripts/lib/ukBaseOsmTwins.mjs";
import { publishedOsmName } from "@/scripts/lib/reviewedOsmNames.mjs";

const ROOT = process.cwd();
const readJson = (relative: string) => JSON.parse(readFileSync(path.join(ROOT, relative), "utf8"));

// 1 m of latitude, near enough everywhere in the UK for a fixture.
const METRE = 1 / 111_000;

describe("a base pub whose curated twin spells its name another way", () => {
  const curated = (name: string, lat = 51.5, id = "venue-curated") => [{ id, name, lat, lng: -0.1 }];
  const owner = (pubName: string, venues: ReturnType<typeof curated>, lat = 51.5) =>
    nearNameOwnerIndex(venues)({ name: pubName, lat, lng: -0.1 });

  it("is owned by that venue across '&', 'The', 'Public House' and an apostrophe", () => {
    expect(owner("The King & Queen", curated("The King and Queen"))).toBe("venue-curated");
    expect(owner("Royal Oak", curated("The Royal Oak Public House"))).toBe("venue-curated");
    expect(owner("The New Inn", curated("The New Inn Public House"))).toBe("venue-curated");
    expect(owner("The Champion", curated("The Champion Public House"))).toBe("venue-curated");
    expect(owner("Paxton’s Head", curated("Paxtons Head"))).toBe("venue-curated");
  });

  it("is a near name, so it holds only within 45 m", () => {
    const venues = curated("The Royal Albert Public House");
    expect(NEAR_NAME_OWNER_RADIUS_M).toBe(45);
    expect(owner("Royal Albert", venues, 51.5 + 44 * METRE)).toBe("venue-curated");
    expect(owner("Royal Albert", venues, 51.5 + 46 * METRE)).toBeNull();
  });

  it("never joins two pubs that only share a word", () => {
    expect(owner("The Bell", curated("The Bell and Crown"))).toBeNull();
    expect(owner("The Crown", curated("The Crown and Anchor"))).toBeNull();
    expect(owner("Public House", curated("The Public House"))).toBeNull();
  });

  it("joins the two names at 121-123 Kew Road only for the reviewed Richmond pair", () => {
    const pub = {
      osmId: "node/27245287", name: "The Shaftesbury Arms",
      address: "121-123, Kew Road, Richmond, TW9 2PN", lat: 51.465564, lng: -0.299238,
    };
    const venue = { id: "venue-i4w5zs", name: "Shaftesbury", lat: 51.4656, lng: -0.299238 };
    const resolve = nearNameOwnerIndex([venue]);
    expect(resolve(pub)).toBe(venue.id);
    expect(resolve({ ...pub, osmId: "node/42" })).toBeNull();
    expect(resolve({ ...pub, name: "New tenant" })).toBeNull();
    expect(resolve({ ...pub, address: "Another street" })).toBeNull();
    expect(resolve({ ...pub, lat: pub.lat + 25 * METRE })).toBeNull();
    expect(nearNameOwnerIndex([{ ...venue, id: "another-pub" }])(pub)).toBeNull();
    expect(owner("The Crown Arms", curated("The Crown"))).toBeNull();
  });

  it.each([
    ["way/108251970", "The Greene Man", "383, Euston Road, London, NW1 3AU", "venue-s68ndf", "Green Man"],
    ["way/299039550", "The Only Running Footman", "5, Charles Street, London, W1J 5DF", "venue-1b9434y", "The Footman"],
    ["way/420644092", "Ye Olde Mitre", "1, Ely Court, London, EC1N 6SJ", "venue-68ns7y", "Ye Old Mitre"],
    ["way/436523538", "Grapes", "39, Fairfield Street, London, SW18 1DX", "venue-1xmac", "The Grapes SW18"],
    ["way/274708128", "The Counting House", "50, Cornhill, London, EC3V 3PD", "venue-25y8c7", "The Counting House, EC3"],
    ["way/142680573", "The Ship", "3, Hart Street, London, EC3R 7NB", "venue-uor2nt", "The Ship EC3"],
    ["way/251032188", "The Beehive", "197, Saint John's Hill, London, SW11 1TH", "venue-1mk5cdp", "The Beehive, Wandsworth"],
    ["node/264796527", "All Bar One Butlers Warf", "Shat Thames, London, SE1 2YG", "venue-ox29s4", "All Bar One Butlers Wharf"],
  ])("matches only the reviewed trading name and address for %s", (osmId, name, address, id, label) => {
    const pub = { osmId, name, address, lat: 51.5, lng: -0.1 };
    const venue = { id, name: label, lat: pub.lat + 11 * METRE, lng: pub.lng };
    const resolve = nearNameOwnerIndex([venue]);
    expect(resolve(pub)).toBe(id);
    expect(resolve({ ...pub, osmId: "way/1" })).toBeNull();
    expect(resolve({ ...pub, address: "Another street" })).toBeNull();
    expect(resolve({ ...pub, name: "Another tenant" })).toBeNull();
    expect(resolve({ ...pub, lat: pub.lat - 10 * METRE })).toBeNull();
    expect(nearNameOwnerIndex([{ ...venue, name: "New operator" }])(pub)).toBeNull();
    expect(nearNameOwnerIndex([{ ...venue, id: "venue-other" }])(pub)).toBeNull();
  });

  it.each([
    ["way/265265245", "The Golden Tooth", "79, Green Lanes, London, N16 9BU", "venue-14i0cfc", "The Leconfield"],
    ["node/289996602", "Three Jolly Butchers", "2, Shepherd Market, London, W1J 7QA", "venue-64ymvx", "Kings Arms (Mayfair)"],
    ["node/169384510", "The Pineapple", "25, Wilfred Street, London, SW1E 6PR", "venue-ra82d1", "Colonies (Victoria)"],
  ])("joins the renamed curated venue only to reviewed %s", (osmId, name, address, id, label) => {
    const pub = { osmId, name, address, lat: 51.5, lng: -0.1 };
    const venue = { id, name, lat: pub.lat + 9 * METRE, lng: pub.lng };
    const resolve = nearNameOwnerIndex([venue]);
    expect(resolve(pub)).toBe(id);
    expect(resolve({ ...pub, osmId: "node/1" })).toBeNull();
    expect(resolve({ ...pub, address: "Another street" })).toBeNull();
    expect(resolve({ ...pub, name: "Another tenant" })).toBeNull();
    expect(resolve({ ...pub, lat: pub.lat - 2 * METRE })).toBeNull();
    expect(nearNameOwnerIndex([{ ...venue, name: label }])(pub)).toBeNull();
    // Another pub of the same name keeps the ordinary near-name match.
    expect(nearNameOwnerIndex([{ ...venue, id: "venue-other" }])(pub)).toBe("venue-other");
  });

  it("keeps the second Simmons in Soho apart from the renamed Greek Street bar", () => {
    const venues = [{ id: "venue-1tftr0s", name: "Simmons", lat: 51.5146, lng: -0.131176 }];
    const manette = { osmId: "way/279088487", name: "Simmons Bar", address: "17, Manette Street, London, W1D 4AS", lat: 51.51493, lng: -0.13028 };
    const greek = { osmId: "way/279088481", name: "Simmons", address: "7, Greek Street, London, W1D 4DF", lat: 51.51461, lng: -0.13106 };
    expect(outerLondonOwnerForPub(manette, venues)).toBeNull();
    expect(outerLondonOwnerForPub(greek, venues)).toBe("venue-1tftr0s");
  });

  it("goes to the nearest of two venues it could be", () => {
    const venues = [
      ...curated("Rose & Crown", 51.5 + 20 * METRE, "venue-far"),
      ...curated("The Rose and Crown", 51.5 + 5 * METRE, "venue-near"),
    ];
    expect(owner("Rose and Crown", venues)).toBe("venue-near");
  });

  it("keeps the Whitehall price record when correcting the spelling of The Old Shades", () => {
    expect(cleanVenueName("The Old Spades", "venue-698bu3")).toBe("The Old Shades");
    expect(cleanVenueName("The Old Spades", "another-pub")).toBe("The Old Spades");
    expect(cleanVenueName("Another operator", "venue-698bu3")).toBe("Another operator");
  });

  it("keeps the previous pub's £5.20 Amstel off the Golden Tooth menu and map", () => {
    const row = { app_price_id: "app_price_001284", pub_name: "The Leconfield", pint_name: "AMSTEL", price_gbp: 5.2 };
    expect(isLivePintPriceRow(row)).toBe(false);
    expect(isCurrentVenueRow(row)).toBe(false);
    expect(cleanVenueName(row.pub_name, "venue-14i0cfc")).toBe("The Golden Tooth");
    expect(cleanVenueName(row.pub_name, "venue-other")).toBe(row.pub_name);
    expect(isLivePintPriceRow({ ...row, app_price_id: "other" })).toBe(true);
    expect(isLivePintPriceRow({ ...row, pub_name: "The Golden Tooth" })).toBe(true);
  });

  it("gives the committed shards one pin for each reviewed pair", () => {
    // Group B of Singularityszn/pubmax#2218: OSM ref -> the curated venue it is.
    const pairs: Record<string, string> = {
      // These five previous joins survive a fresh London slim index without its old spellings.
      w108251970: "venue-s68ndf",
      w299039550: "venue-1b9434y",
      w420644092: "venue-68ns7y",
      w436523538: "venue-1xmac",
      w547522399: "venue-698bu3",
      w265265245: "venue-14i0cfc",
      n27245287: "venue-i4w5zs",
      w223966958: "venue-z09pc0",
      w279088481: "venue-1tftr0s",
      w685890788: "venue-19x32b4",
      w227887265: "venue-18a72vf",
      w659258969: "venue-1jybl1w",
      n280606917: "venue-bggdnc",
      w718214669: "venue-1ogmqc1",
      w430448024: "venue-1vqfgdi",
      w279533213: "venue-phqazo",
      w459902731: "venue-1pnwx8j",
      n14178896030: "venue-xiesdn",
      w651644530: "venue-1pxz2e",
      w232592409: "venue-zxwzrd",
      w514560030: "venue-ydxxrn",
      w633865298: "venue-gugv4t",
      w238385297: "venue-1sxdho2",
      w381748316: "venue-z16rcv",
      n30793153: "venue-1g1ttqf",
      n248921525: "venue-1ye2id6",
      w107803104: "venue-1k9qmvp",
      n489826802: "venue-xn9vmg",
      w660792782: "venue-98o8lf",
      n289996602: "venue-64ymvx",
      n169384510: "venue-ra82d1",
      w298834141: "venue-y9ad5n",
      w481010121: "venue-1vj21fw",
      w416068944: "venue-pl5dbu",
      w667230136: "venue-wtaou3",
    };
    const manifest = readJson("public/data/uk_base/manifest.json") as {
      urlPrefix?: string;
      shards: { id: string }[];
    };
    const owners: Record<string, string> = {};
    for (const shard of manifest.shards) {
      const pack = readJson(path.join("public", manifest.urlPrefix ?? "data/uk_base", `${shard.id}.json`)) as {
        pubs?: unknown[][];
      };
      for (const row of pack.pubs ?? []) {
        const ref = String(row[0]);
        if (ref in pairs) owners[ref] = String(row[5]);
      }
    }
    expect(owners).toEqual(pairs);
  });
});

describe("a pub OpenStreetMap maps twice, as a node and its building's way", () => {

  it("keeps one owner at the reviewed duplicate pins, with the original price IDs", () => {
    const manifest = readJson("public/data/uk_base/manifest.json") as { urlPrefix: string; shards: { id: string }[] };
    const pins = new Map<string, string>();
    for (const shard of manifest.shards) {
      const pack = readJson(path.join("public", manifest.urlPrefix, `${shard.id}.json`)) as { pubs: unknown[][] };
      for (const row of pack.pubs) pins.set(String(row[0]), String(row[5]));
    }
    for (const [extra, owner] of [
      ["n14310603531", "n13965587101"], ["n14455787093", "w715434659"],
      ["w1455853928", "n12021280495"], ["w175423120", "w294936601"], ["w533780746", "n9979619586"],
    ] as const) {
      expect(pins.has(extra), extra).toBe(false);
      expect(pins.get(owner), owner).toBe("");
    }
    expect(pins.get("n14315970253")).toBe("venue-lds-18i7pnx");
    expect(pins.has("n14344888201")).toBe(false);
    const { aliases } = readJson("public/data/uk_base_venue_id_aliases.json");
    expect(aliases["venue-uk-w533780746"]).toBe("venue-uk-n9979619586");
    expect(aliases["venue-uk-w1455853928"]).toBe("venue-uk-n12021280495");
  });

  it("finds each reviewed unnamed pub once without indexing unreviewed unnamed pins", () => {
    const { pubs } = readJson("data/generated/uk_pub_search.json") as { pubs: unknown[][] };
    for (const [ref, name] of [
      ["n14372547775", "Piccadilly Hall"], ["w1571562710", "The Gatehouse"],
      ["w148755881", "Brook Green Hotel"], ["w1442617439", "The Bear’s Paw"],
      ["w849476803", "The Rostrevor Inn"],
      ["w1534692609", "The Angel Inn"],
    ]) expect(pubs.filter((pub) => pub[0] === ref).map((pub) => pub[1])).toEqual([name]);
    expect(pubs.some((pub) => pub[0] === "n2552991019")).toBe(false);
  });

  it("publishes inherited addresses in five-column national search records", () => {
    const { pubs } = readJson("data/generated/uk_pub_search.json") as { pubs: unknown[][] };
    expect(pubs.every((row) => row.length === 5)).toBe(true);
    expect(pubs).toContainEqual([
      "n3898524863", "Golden Lion", "54, Bedhampton Road, Havant, PO9 3EY", 50.85486, -0.99828,
    ]);
    expect(pubs).toContainEqual([
      "n16574759", "The Langley Tavern", "Lepe Road, Southampton, SO45 1XR", 50.80743, -1.36811,
    ]);
    expect(pubs).toContainEqual([
      "n2458210719", "The Brendon Arms", "Vicarage Road, Bude, EX23 8SD", 50.8267, -4.54785,
    ]);
    expect(pubs.some((row) => row[0] === "w1007388063")).toBe(false);
  });

  it("ships the node alone, with the way's address and owner where the node has none", () => {
    const far = ["n3", "The Swan", "", 51.5 + 200 * METRE, -0.1, ""];
    const otherName = ["w4", "The Crown", "", 51.5, -0.1, ""];
    const twoNodes = [
      ["n5", "The Bell", "", 51.6, -0.1, ""],
      ["n6", "The Bell", "", 51.6, -0.1, ""],
    ];
    const { rows, twins } = mergeOsmTwins([
      ["n1", "The Swan", "", 51.5, -0.1, ""],
      ["w2", "the swan", "High Street", 51.5 + 30 * METRE, -0.1, "venue-x"],
      far,
      otherName,
      ...twoNodes,
    ]);
    expect(rows).toEqual([["n1", "The Swan", "High Street", 51.5, -0.1, "venue-x"], far, otherName, ...twoNodes]);
    expect([...twins]).toEqual([["w2", "n1"]]);
  });

  it("keeps one price owner when both shapes exist or only the reviewed building remains", () => {
    const pairs = [
      ["n4713198200", "The Commercial", "w334252380", "The Commerical", 53.417, -2.76589],
      ["n2999937288", "The Bell", "w1411163287", "The Bell Inn", 51.0727, 1.0919],
      ["n2346543034", "Peacock", "w1564972045", "The Peacock Inn", 52.31609, -2.56904],
      ["n412832664", "Swan, Rowberrow", "w1160886593", "The Swan Inn, Rowberrow", 51.32090, -2.78971],
      ["n977661486", "Kings Arms Hotel", "w827852197", "King's Arms", 52.85905, -2.25138],
    ] as const;
    const aliases = readJson("public/data/uk_base_venue_id_aliases.json").aliases;
    const listed = expandUkPriceBundleRows(readJson("public/data/uk_prices/rows.json")) as { venueId: string; standing: string; category: string }[];
    for (const [node, name, way, building, lat, lng] of pairs) {
      const pin = [node, name, "", lat, lng, ""];
      const shape = [way, building, "Street", lat, lng, ""];
      expect([...mergeOsmTwins([pin, shape]).twins]).toEqual([[way, node]]);
      expect(mergeOsmTwins([pin, ["w42", ...shape.slice(1)]]).twins.size).toBe(0);
      expect(mergeOsmTwins([pin, [way, "Other pub", "", lat, lng, ""]]).twins.size).toBe(0);
      expect(mergeOsmTwins([pin, [way, building, "", lat + 30 * METRE, lng, ""]]).twins.size).toBe(0);
      // At Rowberrow the December survey now has only the building. The
      // former node must redirect to it, including the previous menu.
      const [active, removed] = node === "n412832664" ? [way, node] : [node, way];
      const owner = "venue-uk-" + active;
      const retired = "venue-uk-" + removed;
      expect(aliases[retired]).toBe(owner);
      expect(aliases[owner]).toBeUndefined();
      expect(listed.some(r => r.venueId === owner && r.standing === "listed" && r.category === "beer")).toBe(true);
      expect(listed.some(r => r.venueId === retired)).toBe(false);
      if (node === "n412832664") {
        expect(listed.filter(r => r.venueId === owner && r.standing === "listed" && r.category === "wine")).toHaveLength(2);
      }
    }
  });

  it("is one pub only within 50 m", () => {
    const node = ["n1", "The Swan", "", 51.5, -0.1, ""];
    expect(mergeOsmTwins([node, ["w2", "The Swan", "", 51.5 + 49 * METRE, -0.1, ""]]).twins.size).toBe(1);
    expect(mergeOsmTwins([node, ["w2", "The Swan", "", 51.5 + 51 * METRE, -0.1, ""]]).twins.size).toBe(0);
  });

  it("gives the committed shards one pin for each pair #2218 found mapped twice", () => {
    // Group C of Singularityszn/pubmax#2218: the node is kept, the way is not.
    const pairs = { n316951209: "w1499736517", n213434643: "w1414645898" };
    const manifest = readJson("public/data/uk_base/manifest.json") as {
      urlPrefix?: string;
      shards: { id: string }[];
    };
    const refs = new Set<string>();
    for (const shard of manifest.shards) {
      const pack = readJson(path.join("public", manifest.urlPrefix ?? "data/uk_base", `${shard.id}.json`)) as {
        pubs?: unknown[][];
      };
      for (const row of pack.pubs ?? []) refs.add(String(row[0]));
    }
    for (const [node, way] of Object.entries(pairs)) {
      expect(refs.has(node)).toBe(true);
      expect(refs.has(way)).toBe(false);
    }
    const aliases = readJson("public/data/uk_base_venue_id_aliases.json").aliases;
    expect(aliases["venue-uk-w1499736517"]).toBe("venue-uk-n316951209");
    expect(aliases["venue-uk-w1414645898"]).toBe("venue-uk-n213434643");
  });
});

it("keeps a corrected trading name only on the reviewed bar and operator", () => {
  const bar = {
    osmId: "node/4513906045", name: "Cup & Caric", amenity: "bar",
    website: "https://www.irishtavernncl.co.uk/", address: "25, Collingwood Street, Newcastle upon Tyne, NE1 1JE",
  };
  expect(publishedOsmName(bar)).toBe("Cup & Craic");
  expect(publishedOsmName({ ...bar, website: "https://new-tenant.example/" })).toBe(bar.name);
  expect(publishedOsmName({ ...bar, address: "27, Collingwood Street" })).toBe(bar.name);
  expect(publishedOsmName({ ...bar, name: "New operator" })).toBe("New operator");
  expect(publishedOsmName({ ...bar, amenity: "pub" })).toBe(bar.name);
});

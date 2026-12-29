import { expect, it } from "vitest";
import centmap from "@/data/uk_prices/centmap_london.json";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";

const sourceId = "guinness-map-uk";
const source = "The Guinness Map";
const readAt = "2026-12-25T21:43:03.120Z";
const observedAt = "2026-12-24T12:22:14.717Z";
const report = {
  venueId: "venue-uk-w480406112", venueName: "The Man Within Compass", osmId: "way/480406112",
  sourceUrl: "https://www.theguinnessmap.com/guinness-reviews/man-within-compass-loughborough-road-coalville",
  basis: "pint", currency: "GBP", drinkLabel: "Guinness", category: "beer", servingSize: "Pint",
  priceGbp: 5.50, observedAt, readAt, checkedAge: "Reported " + observedAt,
  receiptSha256: "51b58223dda4d3ce912a21452df74f17a774828e113e98f49773c085e1a66bc3",
  evidence: { display: "£5.50 a pint", price: 5.50, at: observedAt, zero: false },
};

it("recognises additional UK towns after checks against local street names", () => {
  for (const place of [
    "ashford", "isle-of-islay", "saint-helens", "royal-hillsborough", "abertillery", "antrim", "portree", "gatwick",
    "lytham-saint-annes", "hamilton", "northampton", "yeovil",
  ]) {
    const path = "/cheapest-guinness-in/city/" + place;
    expect(openDataSourceUrl(sourceId, path, "discovery").pathname).toBe(path);
    expect(() => openDataSourceUrl(sourceId, path)).toThrow();
  }
  expect(() => openDataSourceUrl(sourceId, "/cheapest-guinness-in/city/saint-helens-2", "discovery")).toThrow();
});

it("keeps linked UK Guinness town pages for discovery only", () => {
  const path = "/cheapest-guinness-in/city/aberdeen";
  const url = openDataSourceUrl(sourceId, path, "discovery");
  expect(url.pathname).toBe(path);
  expect(() => openDataSourceUrl(sourceId, path)).toThrow();
  expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(false);
  for (const slug of ["aberdeen/1", "aberdeen?users", "dublin", "new-york", "aberdeen-2"]) {
    expect(() => openDataSourceUrl(sourceId, "/cheapest-guinness-in/city/" + slug, "discovery")).toThrow();
  }
});

it("follows the Northern Ireland directory links without expanding accepted pub evidence", () => {
  for (const path of ["/pub/3-c-s-social-club", "/pub/reids-bar", "/pub/woodville-arms"]) {
    const url = openDataSourceUrl("getpint-ni", path, "discovery");
    expect(url.href).toBe("https://www.getpint.ie" + path);
    expect(() => openDataSourceUrl("getpint-ni", path)).toThrow();
    expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(false);
  }
  for (const path of [
    "/pub/reids-bar-2", "/pub/reids-bar/", "/pub/reids-bar?edit", "/pub/reids-bar?", "/pub/reids-bar#",
    "/pub/unlisted", "/pub/reids-bar/photos",
  ]) {
    expect(() => openDataSourceUrl("getpint-ni", path, "discovery")).toThrow();
  }
});

it("allows discovery of UK pub links without treating the indexes as pint reports", () => {
  for (const [id, path] of [
    [sourceId, "/sitemap.xml"], ["getpint-ni", "/sitemap.xml"],
    ["getpint-ni", "/county/derry"], ["getpint-ni", "/city/belfast"],
  ] as const) {
    const url = openDataSourceUrl(id, path, "discovery");
    expect(url.pathname).toBe(path);
    expect(() => openDataSourceUrl(id, path)).toThrow();
    expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(false);
    expect(() => openDataSourceUrl(id, path + "?edit", "discovery")).toThrow();
  }
  for (const id of [sourceId, "getpint-ni"]) {
    for (const path of ["/county/kerry", "/city/dublin", "/profile", "/reviews", "/app/sitemap.xml"]) {
      expect(() => openDataSourceUrl(id, path, "discovery")).toThrow();
    }
  }
});

it("requires the individual Guinness report and the GBP pint on the same reviewed branch page", () => {
  const rows = [
    report, { ...report, venueId: "venue-uk-w123" }, { ...report, osmId: "node/480406112" },
    { ...report, currency: "EUR" }, { ...report, priceGbp: 4.5 }, { ...report, servingSize: "Half pint" },
    { ...report, drinkLabel: "Guinness 0.0" }, { ...report, evidence: undefined },
    { ...report, receiptSha256: "a".repeat(64) }, { ...report, sourceUrl: report.sourceUrl + "-another" },
    { ...report, evidence: { ...report.evidence, zero: true } },
    { ...report, evidence: { ...report.evidence, display: "£5.50 average" } },
    { ...report, evidence: { ...report.evidence, price: 5.75 } },
    { ...report, evidence: { ...report.evidence, at: readAt } },
  ];
  expect(directoryPriceRows({ source, sourceId, readAt, rows }, sourceId)).toEqual([report]);
});

it("requires the reviewed Poole pub, dated rank and price in the town table", () => {
  const pub = "https://pubscene.co.uk/towns/poole";
  const entry = {
    venueId: "venue-uk-w1096685013", venueName: "The Barking Cat", osmId: "way/1096685013",
    sourceUrl: pub, basis: "pint", currency: "GBP", servingSize: "Pint", category: "beer",
    drinkLabel: "Copper (cask)", priceGbp: 4.7, checkedAge: "Reported 2026-12-28",
    observedAt: "2026-12-28", readAt: "2026-12-28T16:00:01.913Z",
    receiptSha256: "529fd49a72926a922c3b82259a769d9a7d0cb2446ede9df079fb1bfc62263dd1",
    evidence: {
      display: "4BCThe Barking Cat AlehouseCopper (cask)28 Dec 2026£4.70",
      fhrsId: "1353073", heading: "Cheapest verified pints", reportDate: "2026-12-28", rank: 4,
    },
  };
  const cases = [
    entry, { ...entry, priceGbp: 2.35 }, { ...entry, category: "other" },
    { ...entry, sourceUrl: "https://pubscene.co.uk/towns/southampton" },
    { ...entry, venueId: "venue-uk-w162029339" }, { ...entry, servingSize: "Half pint" },
    { ...entry, observedAt: "2026-12-01" }, { ...entry, receiptSha256: "b".repeat(64) },
    ...[{ rank: 3 }, { display: "£4.70" }, { fhrsId: "219989" }, { reportDate: "2026-12" }]
      .map(fields => ({ ...entry, evidence: { ...entry.evidence, ...fields } })),
  ];
  const pack = { sourceId: "pubscene-uk", source: "PubScene", readAt: entry.readAt, rows: cases };
  expect(directoryPriceRows(pack, pack.sourceId)).toEqual([entry]);
  expect(() => openDataSourceUrl(pack.sourceId, "/towns/poole?sort=asc")).toThrow();
  expect(() => openDataSourceUrl(pack.sourceId, "/towns/bournemouth")).toThrow();
  const profile = "/pubs/the-barking-cat-alehouse-poole-1353073";
  expect(openDataSourceUrl(pack.sourceId, profile, "discovery").pathname).toBe(profile);
  expect(() => openDataSourceUrl(pack.sourceId, profile)).toThrow();
});

it("keeps Centmap regular prices with the exact branch, date and served measure", () => {
  const { sourceId, rows } = centmap;
  const pint = rows.find((row) => row.venueName === "The Beehive" && row.drinkLabel === "Pravha")!;
  const bottle = rows.find((row) => row.venueName === "The Beehive" && row.drinkLabel === "Corona")!;
  const extra = rows.find((row) => row.venueName === "The Black Dog" && row.drinkLabel === "Black Dog Lager")!;
  const half = rows.find((row) => row.servingSize === "Half pint")!;
  expect(directoryPriceRows(centmap, sourceId)).toEqual(rows);
  expect(rows.filter((row) => !row.additional).every((row) => row.category === "beer" && row.servingSize === "Pint")).toBe(true);
  expect(half).toMatchObject({ drinkLabel: "Jubel Peach", priceGbp: 3.8, additional: true });
  const altered = [
    { ...pint, venueId: extra.venueId }, { ...pint, osmId: extra.osmId }, { ...pint, sourceUrl: extra.sourceUrl },
    { ...pint, observedAt: pint.readAt }, { ...pint, readAt: extra.readAt }, { ...pint, receiptSha256: extra.receiptSha256 },
    { ...pint, drinkLabel: "Pravha 0%" }, { ...pint, currency: "EUR" }, { ...pint, priceGbp: 6.4 },
    { ...pint, evidence: { ...pint.evidence, section: "Happy hour" } },
    { ...pint, evidence: { ...pint.evidence, menuDate: "1 Jan 2020" } },
    { ...bottle, servingSize: "Pint", additional: undefined }, { ...half, servingSize: "Pint" },
    { ...bottle, additional: undefined }, { ...extra, additional: undefined },
  ];
  expect(directoryPriceRows({ ...centmap, rows: altered }, sourceId)).toEqual([]);
  expect(openDataSourceUrl(sourceId, pint.sourceUrl).href).toBe(pint.sourceUrl);
  for (const url of [
    "/london", "/london/bars", "/london/bars/unreviewed-01234567", "/user/profile",
    pint.sourceUrl + "?edit", pint.sourceUrl + "#offers", pint.sourceUrl.replace("centmap.app", "example.org"),
  ]) expect(() => openDataSourceUrl(sourceId, url)).toThrow();
});

it("uses only regular pints for empty beer listings and preserves the pub's other servings", () => {
  const prices: UkPriceBundleRow[] = [];
  addListingSiteRows(directoryPriceRows(centmap, centmap.sourceId), {
    owners: new Map(), servedRefs: new Set(),
    report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
    listing: { sourceId: centmap.sourceId, publisher: centmap.source }, push: row => prices.push(row),
  });
  expect(prices).toHaveLength(centmap.rows.length);
  expect(prices.every(isValidUkPriceBundleRow)).toBe(true);
  const pins = prices.filter(isRecordedPintPrice);
  expect(new Set(pins.map((row) => row.name))).toEqual(new Set(["The Beehive", "Simmons", "The Market Porter", "Ye Grapes"]));
  expect(pins.filter((row) => row.name === "The Beehive").map((row) => row.priceGbp)).toEqual(Array(6).fill(6.5));
  expect(prices.find((row) => row.name === "The Beehive" && row.drinkLabel === "Corona"))
    .toMatchObject({ servingSize: "Bottle", priceGbp: 4, menuOnly: true });
  expect(prices.filter((row) => row.name === "Thirst Bar").every((row) => row.menuOnly)).toBe(true);
});

it("keeps profile and ranking pages outside the public pint sources", () => {
  expect(openDataSourceUrl(sourceId, report.sourceUrl).href).toBe(report.sourceUrl);
  expect(openDataSourceUrl("getpint-ni", "/pub/the-wild-duck").hostname).toBe("www.getpint.ie");
  expect(openDataSourceUrl("pubscene-uk", "/towns/southampton").hostname).toBe("pubscene.co.uk");
  for (const id of [sourceId, "getpint-ni", "pubscene-uk"]) {
    for (const path of ["/", "/account", "/profiles/1", "/search", "/top", "/pub/the-wild-duck?edit"]) {
      expect(() => openDataSourceUrl(id, path)).toThrow();
    }
  }
});

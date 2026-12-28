import { expect, it } from "vitest";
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

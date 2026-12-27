import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingKey } from "../scripts/lib/ownReadings.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const sourceId = "out-in-chester";
const pack = JSON.parse(readFileSync("data/uk_prices/out_in_chester.json", "utf8")) as Parameters<typeof directoryPriceRows>[0];
const pint = pack.rows.find((row) => row.venueId === "venue-uk-n1782385386" && row.drinkLabel === "John Smith Smooth" && row.servingSize === "Pint")!;

it("limits Out In Chester reads to public prices and individual venue pages", () => {
  for (const path of ["/prices", "/venues/the-shropshire-arms"]) {
    const url = "https://outinchester.com" + path;
    expect(openDataSourceUrl(sourceId, url).href).toBe(url);
  }
  for (const path of ["/", "/login", "/venues", "/api/venues", "/venues/one/photos", "/users/one"]) {
    expect(() => openDataSourceUrl(sourceId, "https://outinchester.com" + path)).toThrow();
  }
});

it("keeps named drinks with their printed measure and records the read date separately", () => {
  const rows = directoryPriceRows(pack, sourceId);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows).toEqual(pack.rows);
  expect(pint).toMatchObject({ category: "beer", priceGbp: 2.7, checkedAge: "Menu photos, date not printed", dateBasis: "read" });
  expect(pint.observedAt).toBe(pint.readAt);
  expect(rows.some((row) => row.category === "beer" && row.servingSize === "Half pint")).toBe(true);
  expect(rows.some((row) => row.category === "alcohol-free" && row.drinkLabel === "Budvar 0%")).toBe(true);
});

it("rejects the wrong pub, changed dates, severed evidence and changes to product or measure", () => {
  const altered = [
    { venueId: "venue-uk-n1" }, { venueName: "Another pub" }, { osmId: "node/1" },
    { sourceUrl: pint.sourceUrl + "?view=other" }, { receiptSha256: "f".repeat(64) },
    { dateBasis: "published" }, { observedAt: "2026-12-21" }, { checkedAge: "Yesterday" },
    { drinkLabel: "John Smith" }, { category: "coffee" }, { servingSize: "Half pint" },
    { priceGbp: 2.702 }, { priceGbp: 4.5 }, { currency: "EUR" },
    { evidence: { ...pint.evidence!, display: "John Smith Smooth ( bottle ) £ 2.70" } },
  ].map((change) => ({ ...pint, ...change }));
  expect(directoryPriceRows({ ...pack, rows: altered }, sourceId)).toEqual([]);
});

it("keeps an undated Chester photo from replacing a dated beer price", () => {
  const output: UkPriceBundleRow[] = [];
  const listing = { sourceId, publisher: pack.source };
  const rows = directoryPriceRows({ ...pack, rows: [pint] }, sourceId);
  const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0 };
  const options = {
    owners: new Map(), servedRefs: new Set(["n1782385386"]), report, listing,
    push: (row: UkPriceBundleRow) => output.push(row),
  };
  addListingSiteRows(rows, { ...options, pinnedKeys: new Set([ownReadingKey(pint.venueId, "beer")]) });
  expect(output).toEqual([]);
  expect(report.droppedReadDatedOnPriced).toBe(1);
  addListingSiteRows(rows, options);
  expect(output).toMatchObject([{ priceGbp: 2.7, servingSize: "Pint", publisher: "Out In Chester" }]);
});

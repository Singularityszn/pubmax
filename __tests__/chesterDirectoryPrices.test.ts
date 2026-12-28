import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { menuServingLabel } from "@/lib/menuServingLabel";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingKey } from "../scripts/lib/ownReadings.mjs";
import { authoritativeBundleRows, isListedMenuRow, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const sourceId = "out-in-chester";
const pack = JSON.parse(readFileSync("data/uk_prices/out_in_chester.json", "utf8")) as Parameters<typeof directoryPriceRows>[0];
const pint = pack.rows.find((row) => row.venueId === "venue-uk-n1782385386" && row.drinkLabel === "John Smith Smooth" && row.servingSize === "Pint")!;

it("limits the Watergates drinks list to the printed measures and unranked extras", () => {
  const watergates = pack.rows.filter((row) => row.venueId === "venue-uk-n5581329427");
  const gin = watergates.find((r) => r.drinkLabel === "Bombay Sapphire" && r.servingSize === "25ml")!;
  const spritz = watergates.find((r) => r.drinkLabel === "Aperol Spritz")!;
  const zero = watergates.find((r) => r.drinkLabel === "Beefeater 0.0%")!;
  const variants = [
    { ...gin, additional: false }, { ...gin, servingSize: "50ml" }, { ...gin, category: "beer" },
    { ...gin, priceGbp: 1 }, { ...gin, receiptSha256: pint.receiptSha256 },
    { ...gin, evidence: { ...gin.evidence!, section: "Spirits" } },
    { ...zero, category: "gin" }, { ...spritz, category: "vodka" }, { ...spritz, servingSize: "Pint" },
    { ...spritz, venueId: pint.venueId, sourceUrl: pint.sourceUrl },
  ];
  expect(directoryPriceRows({ ...pack, rows: variants }, sourceId)).toEqual([]);
  const checked = directoryPriceRows({ ...pack, rows: watergates }, sourceId);
  expect(checked).toHaveLength(147);
  const output: UkPriceBundleRow[] = [];
  addListingSiteRows(checked, {
    listing: { sourceId, publisher: pack.source }, owners: new Map(), servedRefs: new Set(["n5581329427"]),
    report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0 },
    push: (r: UkPriceBundleRow) => output.push(r),
  });
  const shown = parseUkPriceBundleRows(output);
  expect(venueDisplayMenuUpdates(shown)).toHaveLength(checked.length);
  expect(shown.every((row) => row.menuOnly && isListedMenuRow(row))).toBe(true);
  expect(authoritativeBundleRows(shown)).toEqual([]);
});

it("matches the time and digest of the same Chester receipt", () => {
  const samePage = pack.rows.filter((r) => r.sourceUrl === "https://outinchester.com/venues/city-tavern");
  const first = samePage.find((r) => !r.additional)!;
  const second = samePage.find((r) => r.additional)!;
  expect(first.receiptSha256).not.toBe(second.receiptSha256);
  const rows = [
    first, second, { ...first, receiptSha256: second.receiptSha256 },
    { ...second, readAt: first.readAt, observedAt: first.readAt },
    { ...second, venueId: pint.venueId }, { ...second, receiptSha256: pint.receiptSha256 },
  ];
  expect(directoryPriceRows({ ...pack, rows }, sourceId)).toEqual([first, second]);
});

it("shows extra prices and inferred draught sizes without displacing a recorded pint", () => {
  const beer = pack.rows.find((r) => r.drinkLabel === "Alfa La Pinta")!;
  const zero = pack.rows.find((r) => r.drinkLabel === "Guinness 0%" && r.venueName === "Coach House")!;
  const halfBottle = pack.rows.find((r) => r.servingSize === "Half-bottle")!;
  const pitcher = pack.rows.find((r) => r.drinkLabel === "Classic Pimm's pitcher")!;
  const menu = [beer, zero, halfBottle, pitcher];
  const mixed = [
    ...menu, { ...beer, servingSize: "Pint" }, { ...beer, additional: false },
    { ...beer, evidence: { ...beer.evidence!, section: "Bottles & Cans" } },
    { ...beer, drinkLabel: "IPA 330ml", evidence: { ...beer.evidence!, display: "IPA 330ml £ 4.20" } },
    { ...halfBottle, servingSize: "Bottle" }, { ...zero, category: "beer" },
  ];
  const checked = directoryPriceRows({ ...pack, rows: mixed }, sourceId);
  expect(checked).toEqual(menu);
  const output: UkPriceBundleRow[] = [];
  addListingSiteRows(checked, {
    listing: { sourceId, publisher: pack.source }, owners: new Map(),
    servedRefs: new Set(menu.map((r) => r.venueId.slice(9))),
    pinnedKeys: new Set([ownReadingKey(beer.venueId, "beer")]),
    report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0 },
    push: (r: UkPriceBundleRow) => output.push(r),
  });
  const shown = parseUkPriceBundleRows(output);
  expect(shown.filter(isListedMenuRow).map((r) => [r.category, r.servingSize])).toEqual([
    ["beer", "Pint (assumed)"], ["alcohol-free", "Pint (assumed)"], ["wine", "Half-bottle"], ["cocktail", "Pitcher"],
  ]);
  expect(authoritativeBundleRows(shown)).toEqual([]);
});

it("keeps each coffee tied to its own Chester menu and amount", () => {
  const names = ["Lavazza Coffee", "Irish Coffee", "Speciality coffee", "Cafetiere of Coffee"];
  const input = names.map((name) => pack.rows.find((row) => row.drinkLabel === name && row.additional)!);
  const rows = parseUkPriceBundleRows(input.map((row) => ({
    venueId: row.venueId, name: row.venueName, drinkLabel: row.drinkLabel, category: row.category,
    priceGbp: row.priceGbp, sourceUrl: row.sourceUrl, publisher: pack.source, observedAt: row.observedAt,
    lane: "listing-site", standing: "listed", menuOnly: true, servingSize: row.servingSize,
  })));
  expect(rows).toHaveLength(4);
  expect(venueDisplayMenuUpdates(rows).map((update) => update.drinkName)).toEqual(names);
  const [one, two] = rows;
  expect(venueDisplayMenuUpdates([
    { ...one!, venueId: two!.venueId }, { ...one!, sourceUrl: two!.sourceUrl },
    { ...one!, priceGbp: 7 }, { ...one!, servingSize: "Bottle" }, { ...one!, menuOnly: undefined },
  ])).toEqual([]);
});

it("keeps the assumed pint visible when the basket adds parentheses", () => {
  for (const category of ["beer", "alcohol-free"]) {
    expect(menuServingLabel(category, "Pint (assumed)", "Guinness", pack.source)).toBe("Pint (assumed)");
    expect(menuServingLabel(category, "Pint (assumed)", "Guinness", pack.source, "basket")).toBe("Pint, assumed");
    expect(menuServingLabel(category, "Half pint", "Guinness", pack.source, "basket")).toBe("Half pint");
  }
});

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

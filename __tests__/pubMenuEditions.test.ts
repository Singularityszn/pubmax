import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { venueMenuNote } from "@/lib/menuTerms";
import { parseSiteHarvestLedgerText } from "@/lib/siteHarvestLedgerCore";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const lords = "venue-uk-w169291627";
const lion = "venue-uk-w174015901";
const queen = "venue-uk-w286088040";
const surprise = "venue-tih8y3";

function editions() {
  const text = readFileSync("data/uk_prices/operator_menus_2026_12.jsonl", "utf8");
  return parseSiteHarvestLedgerText(text.split("\n").filter((line) =>
    [lords, lion, queen, surprise].some((id) => line.includes(id))).join("\n"))
    .filter((row) => [
      "2026-12-29T05:19:08.356Z", "2026-12-29T05:20:18.650Z",
      "2026-12-29T05:20:03.883Z", "2026-12-29T04:46:23.042Z",
    ].includes(row.observedAt ?? ""))
    .map(({ venueId, name, host, sourceUrl, observedAt, category, drinkLabel, servingSize, priceGbp, menuOnly }) => ({
      venueId, name, publisher: host, sourceUrl, observedAt, category, drinkLabel, servingSize, priceGbp, menuOnly,
      lane: "site-harvest", standing: "listed",
    }));
}

it("keeps the four earlier menus available without changing the pint or category comparison", () => {
  const rows = editions();
  const accepted = parseUkPriceBundleRows(packUkPriceBundleRows(rows));
  expect(rows).toHaveLength(419);
  expect(accepted).toMatchObject(rows);
  expect(venueDisplayMenuUpdates(accepted)).toHaveLength(419);
  expect(authoritativeBundleRows(accepted)).toEqual([]);
  expect(namedBundleMenuUpdates(accepted)).toEqual([]);
  expect(accepted.some(listedBeerPintRow)).toBe(false);

  for (const [pub, label, category, size, amount] of [
    [lords, "Beer Street", "beer", "Pint", 4.95],
    [lords, "Beer Street", "beer", "440ml can", 5.6],
    [lords, "Guinness Draught 0.0%", "alcohol-free", "Bottle or can", 6],
    [lords, "Jack Daniels", "whisky", "25ml", 5.2],
    [lords, "Jack Daniels", "whisky", "50ml", 9.9],
    [lion, "John Smith’s", "beer", "Half pint", 2.5],
    [lion, "John Smith’s", "beer", "Pint", 5],
    [queen, "Heineken 0.0", "alcohol-free", "Pint", 5.6],
    [queen, "Baileys", "other", "50ml", 5.5],
    [surprise, "Cherry Negroni", "cocktail", "Not stated", 14],
  ] as const) {
    const serving = accepted.filter((row) => row.venueId === pub && row.drinkLabel === label && row.servingSize === size);
    expect(serving).toHaveLength(1);
    expect(serving[0]).toMatchObject({ category, priceGbp: amount, menuOnly: true });
  }
  expect(accepted.some((row) => row.venueId === lion && row.drinkLabel === "Guinness" && row.servingSize === "Pint")).toBe(false);
});

it("limits the special measure to the named pour on its own menu edition", () => {
  const beer = editions().find((row) => row.drinkLabel === "Beer Street" && row.servingSize === "Pint");
  expect(beer).toBeDefined();
  expect(parseUkPriceBundleRows([
    { ...beer, observedAt: "2026-12-30" },
    { ...beer, menuOnly: undefined },
    { ...beer, venueId: lion },
    { ...beer, publisher: "another.example" },
    { ...beer, category: "wine" },
    { ...beer, drinkLabel: "Another beer" },
  ])).toEqual([]);
  expect(venueMenuNote(lords)).toContain("event nights");
  expect(venueMenuNote(lion)).toContain("September 2026");
  expect(venueMenuNote(queen)).toContain("measures");
  expect(venueMenuNote(surprise)).toContain("autumn 2026");
});

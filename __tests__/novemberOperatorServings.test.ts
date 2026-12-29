import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseSiteHarvestLedgerText } from "@/lib/siteHarvestLedgerCore";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const chequers = {
  venueId: "venue-uk-w218162795", name: "The Chequers Inn", publisher: "the-chequers-ettington.co.uk",
  sourceUrl: "https://www.the-chequers-ettington.co.uk/s/Drinks-Menu.pdf",
  observedAt: "2026-11-30T23:20:29.967Z", category: "gin", drinkLabel: "Beefeater", priceGbp: 3.45,
  servingSize: "25ml", menuOnly: true, lane: "site-harvest", standing: "listed",
};
const talbot = {
  ...chequers, venueId: "venue-uk-w211942078", name: "The Talbot", publisher: "thetalbotbrockley.co.uk",
  sourceUrl: "https://www.thetalbotbrockley.co.uk/s/Drinks-Menu.pdf",
  observedAt: "2026-11-30T23:20:29.636Z", category: "whisky", drinkLabel: "Maker’s Mark", priceGbp: 3.6,
};
const brownswood = {
  ...chequers, venueId: "venue-1vse4lh", name: "The Brownswood", publisher: "thebrownswood.co.uk",
  sourceUrl: "https://thebrownswood.co.uk/drinks-menu/", observedAt: "2026-11-30T23:20:07.972Z",
  category: "cocktail", drinkLabel: "Bloody Mary", servingSize: "Single", priceGbp: 7,
};
it("uses the Chequers second column and the Talbot first column for halves", () => {
  const prices = ["site_harvest", "operator_menus_2026_12"].flatMap((file) => {
    const text = readFileSync(join(process.cwd(), "data/uk_prices", file + ".jsonl"), "utf8");
    return parseSiteHarvestLedgerText(text.split("\n").filter((line) =>
      line.includes(chequers.venueId) || line.includes(talbot.venueId)).join("\n"));
  });
  for (const [pub, names, half, pint] of [
    [chequers, ["Purity Pure Gold", "Butty Bach"], 2.35, 4.60],
    [talbot, ["Harvey’s Brewery Sussex Best Bitter", "Brockley Brewery Guest Ale"], 2.90, 5.50],
  ] as const) {
    for (const name of names) {
      const pours = prices.filter((row) => row.venueId === pub.venueId && row.observedAt === pub.observedAt &&
        row.sourceUrl === pub.sourceUrl && row.drinkLabel === name);
      expect(pours).toHaveLength(2);
      expect(pours.find((row) => row.servingSize === "Half pint")).toMatchObject({ priceGbp: half, menuOnly: true });
      expect(pours.find((row) => row.servingSize?.toLowerCase() === "pint")?.priceGbp).toBe(pint);
    }
  }
});

const servings = [
  chequers, talbot, brownswood,
  { ...brownswood, servingSize: "Double", priceGbp: 10.5 },
  { ...brownswood, category: "vodka", drinkLabel: "Ramsbury", servingSize: "25ml", priceGbp: 5.3 },
  { ...brownswood, category: "gin", drinkLabel: "Ramsbury", servingSize: "25ml", priceGbp: 5.1 },
];

it("shows each archived serving without replacing ordinary prices", () => {
  const parsed = parseUkPriceBundleRows(packUkPriceBundleRows(servings));
  expect(parsed).toMatchObject(servings);
  expect(venueDisplayMenuUpdates(parsed)).toHaveLength(servings.length);
  expect(authoritativeBundleRows(parsed)).toEqual([]);
  expect(namedBundleMenuUpdates(parsed)).toEqual([]);
});

it("limits the menu-only rule to the original named servings, venue and observation", () => {
  const differentDay = "2026-12-19T20:00:00Z";
  for (const row of servings) {
    const invalid = [
      { ...row, venueId: "venue-uk-w1" },
      { ...row, sourceUrl: row.sourceUrl + "?other=1" },
      { ...row, observedAt: differentDay },
      { ...row, publisher: "another.example" },
      { ...row, drinkLabel: "Another drink" },
      { ...row, category: "wine" },
      { ...row, servingSize: "125ml" },
      { ...row, menuOnly: undefined },
    ];
    expect(parseUkPriceBundleRows(invalid)).toEqual([]);
    const later = { ...row, menuOnly: undefined, observedAt: differentDay };
    expect(authoritativeBundleRows(parseUkPriceBundleRows([later]))).toHaveLength(1);
  }
});

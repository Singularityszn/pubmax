import { describe, expect, it } from "vitest";

import { readChainPintPrices } from "@/lib/harvest/chainMenuPrices";
import {
  findUkPriceCandidates,
  pageText,
  printedPageText,
  printedPriceLayout,
  readKeylessUkPriceDecisions,
  readVenueDrinkPrices,
} from "@/lib/harvest/ukPriceCrawl";

const thirds = [
  ["1/3", "one-third"], ["1 / 3", "one-third"], ["⅓", "one-third"],
  ["one-third", "one-third"], ["one third", "one-third"],
  ["2/3", "two-thirds"], ["2 / 3", "two-thirds"], ["⅔", "two-thirds"],
  ["two-thirds", "two-thirds"], ["two thirds", "two-thirds"],
] as const;

describe("serving holds before printed item boundaries", () => {
  it.each(thirds)("holds all prices on a line with the explicit %s serving", (measure) => {
    const prefix = `Guinness pint £6.2;(${measure} pint) Kernel stout £6.00`;
    const suffix = `Kernel stout £6.0 (${measure} pint)•Guinness pint £6.20`;
    for (const text of [prefix, suffix]) {
      const html = `<p>${text}</p>`;
      expect(readVenueDrinkPrices(text).kept, text).toEqual([]);
      expect(readVenueDrinkPrices(html, "html").kept, text).toEqual([]);
      expect(readChainPintPrices(html).kept, text).toEqual([]);
    }
  });

  it("holds a pint beside a fractional measure in a separate paragraph", () => {
    const html = "<p>Guinness pint £6.20</p><p>(1/3 pint)</p>";
    expect(readVenueDrinkPrices(html, "html").kept).toEqual([]);
    expect(readChainPintPrices(html).kept).toEqual([]);
    const wrapped = "<p>Guinness pint £6.20<br>(1/3 pint)</p>";
    expect(readVenueDrinkPrices(wrapped, "html").kept).toEqual([]);
    expect(readChainPintPrices(wrapped).kept).toEqual([]);
  });

  it.each([
    "1/3 off Peroni pint £5.20",
    "Peroni pint 1/3 off £5.20",
    "Peroni pint £5.20 1/3 off",
    "1/3 discount on Peroni pint £5.20",
    "Peroni pint £5.20 (1/3) discount",
    "Peroni pint £5.20 1/3 off draught",
    "Peroni pint £5.20, 2/3 discount",
    "Peroni pint £5.20: 2/3 discount",
    "Peroni pint £5.20, members get 2/3 discount",
    "Peroni pint £5.20: St. Patrick’s Day 2/3 discount",
    "Peroni pint £5.20: members get a 2/3 discount offer",
  ])("holds an adjacent pint beside %s", (offer) => {
    const plainPint = "Guinness pint £6.20";
    for (const text of [`${offer};${plainPint}`, `${plainPint};${offer}`]) {
      expect(readVenueDrinkPrices(text).kept, text).toEqual([]);
      expect(readChainPintPrices(`<p>${text}</p>`).kept, text).toEqual([]);
    }
  });
});

describe("canonical reader evidence after a printed wrap", () => {
  it("preserves an admitted beer name and a price before its pint measure", () => {
    const menu = "<p>Camden Hells<br>pint £6.30</p><p>Guinness<br>£6.20 pint</p>";
    const expected = [
      { drinkLabel: "Camden Hells pint", category: "beer", priceGbp: 6.3 },
      { drinkLabel: "Guinness", category: "beer", priceGbp: 6.2 },
    ];
    expect(readVenueDrinkPrices(menu, "html").kept).toMatchObject(expected);
    expect(readChainPintPrices(menu).kept).toMatchObject(expected.map(({ drinkLabel, priceGbp }) => ({ drinkLabel, priceGbp })));
    const prices = findUkPriceCandidates(pageText(menu, true, "html"));
    expect([...readKeylessUkPriceDecisions(menu, "html").keys()]).toEqual(prices.map(({ at }) => at));
  });
});

describe("item evidence and reader policy", () => {
  it.each(["Happy hour", "HAPPY HOUR:", "Today's offers", "Lunch offers", "Happy<br>hour", "Only for members"])(
    "keeps the standalone %s condition for both prices",
    (heading) => {
      const menu = "<p>" + heading + "<br>Guinness pint £6.20; Madri pint £6.40</p>";
      expect(readVenueDrinkPrices(menu, "html").drops)
        .toEqual(["offer-not-a-menu-price", "offer-not-a-menu-price"]);
      expect(readChainPintPrices(menu).kept).toEqual([]);
    },
  );

  it.each([
    "Served with a burger<br>Guinness pint £6.20",
    "Served<br>with olives<br>Guinness pint £6.20",
    "Served with<br>wine<br>Guinness pint £6.20",
    "Served with a burger<br>Guinness<br>pint £6.20",
    "Served<br>with olives<br>Guinness<br>pint £6.20",
  ])("checks the note before the named price without making it part of the name in %s", (body) => {
    const html = "<p>" + body + "</p>";
    expect(readVenueDrinkPrices(html, "html").drops).toEqual(["food-word-nearby"]);
    expect(readChainPintPrices(html).kept).toEqual([]);
    const [price] = [...printedPriceLayout(printedPageText(html, "html")).prices.values()];
    expect(price).toMatchObject({ label: "Guinness pint" });
  });
});

describe("offer heading scope", () => {
  it.each([
    ["the next heading", "<section><h2>Happy hour: 2 for £10</h2><p>Guinness pint £6.20</p><h2>Drinks</h2><p>Madri pint £6.40</p></section>", false],
    ["an inline container close", "<aside><h2>Happy hour: 2 for £10</h2><span>Guinness pint £6.20</span></aside><span>Madri pint £6.40</span>", false],
    ["a heading that prices its own pint", "<section><h2>Guinness pint £6.20 happy hour</h2><p>Madri pint £6.40</p></section>", false],
    ["a happy hour named pint", "<section><h2>Happy hour: Guinness pint £6.20</h2><p>Madri pint £6.40</p></section>", false],
    ["a same-level regular heading", "<section><h2>Only for members</h2><p>Guinness pint £6.20</p><h2>Regular beers</h2><p>Madri pint £6.40</p></section>", false],
    ["regular beers", "<pre>Happy hour\nGuinness pint £6.20\nRegular beers\nMadri pint £6.40</pre>", false],
    ["nothing after a multi-buy heading", "<section><h2>Guinness pint 2 for £10</h2><p>Madri pint £6.40</p></section>", true],
    ["nothing at cask ale", "<pre>Happy hour\nGuinness pint £6.20\nCask ale\nMadri pint £6.40</pre>", true],
  ])("ends the offer at %s", (_boundary, menu, scoped) => {
    const page = printedPageText(menu, "text", { preserveSourceLines: true });
    const claims = [...printedPriceLayout(page).prices.values()];
    expect(claims.map(({ raw, scopedOffer }) => [raw.priceGbp, Boolean(scopedOffer)]).at(-1)).toEqual([6.4, scoped]);
  });
});

describe("complete price tokens at item boundaries", () => {
  const separators = [
    " ",
    ...[",", ".", ";", ":", "|", "•", "·", "!", "?"].flatMap((mark) =>
      [mark, `${mark} `, ` ${mark}`, ` ${mark} `]),
    " - ", "  -  ", "\t-\t",
  ];

  it.each([
    ["£6", "£7", 6, 7],
    ["£6.2", "£6.4", 6.2, 6.4],
    ["£6.20", "£6.40", 6.2, 6.4],
    ["£6.2", "£6.40", 6.2, 6.4],
  ] as const)("keeps complete %s and %s figures across every separator", (first, second, firstPrice, secondPrice) => {
    for (const separator of separators) {
      const line = `Guinness pint ${first}${separator}Madri pint ${second}`;
      expect(findUkPriceCandidates(line).map((row) => row.priceGbp), line).toEqual([firstPrice, secondPrice]);
    }
  });

  it.each(["£6.200", "£6.20.5", "£123", "£6.2x", "£6.20GBP"])("does not split a malformed %s token into a price", (price) => {
    const line = `Guinness pint ${price}`;
    expect(findUkPriceCandidates(line), line).toEqual([]);
  });
});

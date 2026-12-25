// WHAT A PUB'S OWN PAGE IS ALLOWED TO YIELD.
//
// The first run of this crawler read a Brewers Fayre banner saying
// "happy hour 2 for £9" beside the word "pint" and wrote £9 onto 27 pubs as the
// price of a beer. Every case below is one of the rules that stops that,
// written from the page text that caused it.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { extractPintPrices } from "@/lib/harvest/tavilyPintPrices";
import { extractVenueDrinkPrices } from "@/lib/harvest/tavilyVenueDrinkPrices";
import {
  MIN_PRICED_LINES_FOR_LIST,
  cheapestPerCategory,
  isLikelyMenuUrl,
  pageMayPriceThisPub,
  pageNamesAnotherBranch,
  pageStatesADrinksList,
  pageText,
  readVenueDrinkPrices,
  readKeylessUkPriceDecisions,
} from "@/lib/harvest/ukPriceCrawl";

const drinksList = `
<html><body>
  <h2>Draught</h2>
  <p>Madri pint &pound;6.20</p>
  <p>Guinness pint &pound;6.40</p>
  <p>Neck Oil pint &pound;6.80</p>
  <p>House red wine 175ml &pound;7.50</p>
  <p>Gordon's gin and tonic &pound;8.00</p>
</body></html>`;

describe("what a page states", () => {
  it("keeps named pint prices before a cider heading", () => {
    const menus = [`Beer\nAecht Schlenkerla Rauchbier – Märzen pint £8.25\nInfinity Dark pint £6.60\nBrixton Haze Multiverse Nelson pint £6.50\nConfetti Moment pint £7.80\nCider\nWood For the Trees pint £6.00`,
      `Beer\nNastro Azzurro pint £6.95\nHelles pint £7.50\nPeople, Money, Space, Time pint £7.30\nJack Frost pint £5.65\nLondon Pride pint £5.45\nCider\nFire Dancer pint £5.75`];
    const rows = menus.flatMap((menu) => readVenueDrinkPrices(menu).kept);
    for (const [drinkLabel, priceGbp] of [
      ["Infinity Dark", 6.6], ["Brixton Haze Multiverse Nelson", 6.5], ["Confetti Moment", 7.8],
      ["People, Money, Space, Time", 7.3], ["Jack Frost", 5.65], ["London Pride", 5.45]] as const) {
      expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ drinkLabel: `${drinkLabel} pint`, priceGbp, servingSize: "pint" })]));
    }
  });
  it.each([
    "Guinness pint £6.20 Kernel stout £6.00 (2/3)",
    "Guinness pint £6.20 Kernel stout (2/3) £6.00",
    "Kernel stout £6.00 (2/3) Guinness pint £6.20",
    "Kernel stout (2/3) £6.00 Guinness pint £6.20",
    "Guinness pint £6.20 Kernel stout £6.00 ⅔",
    "Kernel stout £6.00 ⅔ Guinness pint £6.20",
    "Guinness pint £6.20 Kernel stout £6.00 (1/3)",
    "Kernel stout £6.00 (⅓) Guinness pint £6.20",
    "Guinness pint £6.20\n2/3 Kernel stout £6.00",
  ])("withholds both prices beside a fractional pour: %s", (row) => {
    for (const format of ["html", "text"] as const) {
      const reading = readVenueDrinkPrices(format === "html" ? `<p>${row.replace(/\n/g, "</p><p>")}</p>` : row, format);
      expect(reading.kept).toEqual([]);
      expect(reading.drops).toEqual(Array(2).fill("fractional-measure-not-a-pint"));
    }
  });

  it("withholds Small Beer fractional pours and their neighbouring prices", () => {
    // Small Beer drinks page, read 23 October 2026. Each paragraph is one item.
    const menu = `<p>Never Come Back, Hazy IPA, 6.5%, Two Flints (Windsor) £8.60(2/3)</p>
      <p>Locals, IPA, 6%, Beak (Lewes) £7.40 (2/3)</p>
      <p>Dest, Pilsner, 5%, Beak (Lewes) £7.50</p>
      <p>Cascade, Dry Stout, 4.6%, The Kernel (Bermondsey) £6.00(2/3)</p>`;
    const reading = readVenueDrinkPrices(menu, "html");
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toEqual(Array(4).fill("fractional-measure-not-a-pint"));
  });

  it("does not let an unknown price-first name inherit the previous cocktail's spirit", () => {
    const reading = readVenueDrinkPrices(`<p>£12 Clover Club</p><p>Sacred Gin, Lemon, Dry Vermouth</p>
      <p>£10 Topsfield Tea</p><p>Vodka, Lemon, Brewed Tea, Peach Syrup</p>
      <p>Tequila, Cointreau, Lime, Jalapeno, Tajin Rim £10 Pisco Sour</p>`, "html");
    expect(reading.kept.map(({ category, priceGbp, drinkLabel }) => ({ category, priceGbp, drinkLabel }))).toEqual([
      { category: "cocktail", priceGbp: 12, drinkLabel: "Clover Club" },
      { category: "cocktail", priceGbp: 10, drinkLabel: "Pisco Sour" },
    ]);
  });

  it("keeps the 440ml can heading with every beer until the next section", () => {
    const reading = readVenueDrinkPrices(`<p>LOW ABV (440ml Cans)</p>
      <p>Cosmic Turtle, NEIPA, 0.5%, Below Brew (Bath) £6.90</p>
      <p>Wild Juice Chase, Juicy Pale Ale, 0.5%, Below Brew (Bath) £6.90</p>
      <p>Forgot to Take my Pils, Pilsner, 0.5%, Below Brew (Bath) £6.90</p>
      <p>Draught</p><p>Guinness pint £6.20</p>`, "html");
    expect(reading.kept.map((row) => [row.priceGbp, row.servingSize]))
      .toEqual([[6.9, "440ml"], [6.9, "440ml"], [6.9, "440ml"], [6.2, "pint"]]);
    expect(reading.drops).toEqual([]);
  });

  it.each(["Bottled Beers", "Bottled Beers & Ciders"])("ends %s at the captured On Draught heading", (heading) => {
    for (const format of ["text", "html"] as const) {
      const lines = [heading, "Peroni £5.50", "On Draught", "Guinness £6.20"];
      const menu = format === "text" ? lines.join("\n") : lines.map((line) => `<p>${line.replace(/&/g, "&amp;")}</p>`).join("");
      const reading = readVenueDrinkPrices(menu, format);
      expect(reading.kept.map((row) => [row.category, row.priceGbp, row.servingSize, Boolean(row.item?.packaged)]))
        .toEqual([["beer", 5.5, "bottle", true], ["beer", 6.2, "unknown", false]]);
      expect(reading.drops).toEqual([]);
      const decisions = [...readKeylessUkPriceDecisions(menu, format).values()];
      expect(decisions.map((decision) => decision.drop ?? decision.kept?.priceGbp)).toEqual([5.5, 6.2]);
    }
  });

  it.each([
    ["4.0%", "beer"], ["10.0%", "beer"], ["0.5%", "beer"],
    ["0%", "alcohol-free"], ["0.0%", "alcohol-free"], ["0.00%", "alcohol-free"],
    ["alcohol-free", "alcohol-free"],
  ])("classifies complete strength token %s as %s", (strength, category) => {
    for (const name of ["Shenanigans Lager", "Guinness", "Heineken"]) {
      const reading = readVenueDrinkPrices(`<p>${name} ${strength} £3.70</p>`);
      expect(reading.kept).toEqual([
        expect.objectContaining({ category, priceGbp: 3.7 }),
      ]);
    }
  });

  it.each(["alcohol-free lager", "alcohol free lager", "non-alcoholic lager"])(
    "keeps explicit %s while refusing free-drink promotions", (label) => {
      expect(readVenueDrinkPrices(`<p>${label} £3.70</p>`).kept).toEqual([
        expect.objectContaining({ category: "alcohol-free", priceGbp: 3.7 }),
      ]);
      expect(readVenueDrinkPrices(`<p>${label} £3.70 with free crisps</p>`).kept).toEqual([]);
    },
  );

  it.each(["p", "li", "div", "section", "article", "tr"])(
    "does not join wine measures across separate %s items", (tag) => {
      const item = (text: string) => tag === "tr" ? `<tr><td>${text}</td></tr>` : `<${tag}>${text}</${tag}>`;
      for (const size of ["125ml", "175ml", "250ml"]) {
        const body = `${item("Rioja 125ml £5.25")}${item(`${size} £10.50`)}${item("Gordon's gin £8.00")}`;
        const reading = readVenueDrinkPrices(tag === "tr" ? `<table>${body}</table>` : body);
        expect(reading.kept.filter((row) => row.priceGbp === 10.5)).toEqual([]);
        expect(reading.kept.find((row) => row.priceGbp === 5.25)).toMatchObject({
          category: "wine", drinkLabel: "Rioja", servingSize: "125ml",
        });
      }
    },
  );

  it("reads the text a reader sees and drops what a script says", () => {
    const text = pageText('<script>var p = "£4.00";</script><p>Madri pint &pound;6.20</p>');
    expect(text).toBe("Madri pint £6.20");
  });

  it("keeps a stated price per drink and names its category", () => {
    const reading = readVenueDrinkPrices(drinksList);
    expect(cheapestPerCategory(reading)).toEqual([
      { category: "beer", priceGbp: 6.4, drinkLabel: "Guinness pint", servingSize: "pint" },
      { category: "beer", priceGbp: 6.2, drinkLabel: "Madri pint", servingSize: "pint" },
      { category: "beer", priceGbp: 6.8, drinkLabel: "Neck Oil pint", servingSize: "pint" },
      { category: "gin", priceGbp: 8, drinkLabel: "Gordon's gin and tonic" },
      { category: "wine", priceGbp: 7.5, drinkLabel: "House red wine", servingSize: "175ml" },
    ]);
  });

  it("keeps each explicitly priced Sydney Arms wine glass with its own name and measure", () => {
    // Minimal excerpt of the permission-checked 29 Sep menu capture. Btl has
    // no stated volume and its price is outside the glass-wine band.
    const menu = `<p>Chardonnay, Pays D&#8217;oc, France<br />
125ml £5.50 250ml £11.00 Btl £31.50</p>
<p>Rioja, Spain<br />
125ml £5.25 250ml £10.50 Btl £30.00</p>`;
    const rows = cheapestPerCategory(readVenueDrinkPrices(menu));
    expect(rows.filter((row) => row.category === "wine")).toEqual([
      { category: "wine", priceGbp: 5.5, drinkLabel: "Chardonnay, Pays D’oc, France", servingSize: "125ml" },
      { category: "wine", priceGbp: 11, drinkLabel: "Chardonnay, Pays D’oc, France", servingSize: "250ml" },
      { category: "wine", priceGbp: 5.25, drinkLabel: "Rioja, Spain", servingSize: "125ml" },
      { category: "wine", priceGbp: 10.5, drinkLabel: "Rioja, Spain", servingSize: "250ml" },
    ]);
    expect(rows.some((row) => row.servingSize === "Btl" || row.servingSize === "750ml")).toBe(false);
  });

  it("uses wine section headings for named glass pairs without lending them to sibling sections", () => {
    // Excerpts from the permission-checked Sydney Arms capture, with adjacent
    // non-wine sections to pin the section boundary.
    const menu = `<div class="menubox"><div class="title"><h1>white</h1></div>
      <p>Gavi de Gavi, Italy<br />125ml £7.00 250ml £14.00 Btl £39.95</p></div>
      <div class="menubox"><div class="title"><h1>red</h1></div>
      <p>Faithful Hound, South Africa<br />125ml £7.00 250ml £14.00 Btl £39.95</p></div>
      <div class="menubox"><div class="title"><h1>rosé</h1></div>
      <p>Côtes de Provence, France<br />125ml £6.50 250ml £13.00 Btl £37.50</p></div>
      <div class="menubox"><div class="title"><h1>soft drinks</h1></div>
      <p>Garden Fizz<br />125ml £2.50 250ml £4.00</p></div>
      <div class="menubox"><div class="title"><h1>no alcohol</h1></div>
      <p>Orchard Light<br />125ml £4.00 250ml £6.00</p></div>
      <div class="menubox"><div class="title"><h1>cocktails</h1></div>
      <p>Evening Bloom<br />125ml £8.00 250ml £12.00</p></div>`;
    const reading = readVenueDrinkPrices(menu);
    const wine = cheapestPerCategory(reading).filter((row) => row.category === "wine");
    expect(wine).toEqual([
      { category: "wine", priceGbp: 6.5, drinkLabel: "Côtes de Provence, France", servingSize: "125ml" },
      { category: "wine", priceGbp: 13, drinkLabel: "Côtes de Provence, France", servingSize: "250ml" },
      { category: "wine", priceGbp: 7, drinkLabel: "Faithful Hound, South Africa", servingSize: "125ml" },
      { category: "wine", priceGbp: 14, drinkLabel: "Faithful Hound, South Africa", servingSize: "250ml" },
      { category: "wine", priceGbp: 7, drinkLabel: "Gavi de Gavi, Italy", servingSize: "125ml" },
      { category: "wine", priceGbp: 14, drinkLabel: "Gavi de Gavi, Italy", servingSize: "250ml" },
    ]);
    expect(wine.some((row) => /Garden Fizz|Orchard Light|Evening Bloom/.test(row.drinkLabel ?? ""))).toBe(false);
  });

  it.each([
    ["a cocktail heading above a beer", "<h2>Spritz Season</h2><ul><li>Camden Hells £6.50</li></ul>", 6.5],
    ["a zero-strength heading above a beer", "<h2>0% on the bar</h2><ul><li>Camden Hells £6.50</li></ul>", 6.5],
    ["a cocktail description above the next beer", "<ul><li>Hugo £9</li><li>Elderflower spritz, prosecco, mint</li><li>Guinness £5.90</li></ul>", 5.9],
    ["a zero-strength description above the next beer", "<ul><li>Lucky Saint £5.20</li><li>0% unfiltered lager</li><li>Guinness £5.90</li></ul>", 5.9],
    ["a zero-strength name above its own description", "<div><h4>Lucky Saint 0%</h4><p>Unfiltered lager £5.20</p></div>", 5.2],
    ["a cocktail name above its own description", "<h4>Picante Spritz</h4><p>Altos Plata tequila, Beesou honey, green chilli, lime, soda £12.00</p>", 12],
  ])("refuses a figure whose printed name is ambiguous after %s", (_case, menu, priceGbp) => {
    const reading = readVenueDrinkPrices(menu);
    expect(reading.kept.find((row) => row.priceGbp === priceGbp)).toBeUndefined();
    expect(reading.drops).toContain("item-name-ambiguous");
  });

  it("refuses an offer, however clearly it names a drink", () => {
    const reading = readVenueDrinkPrices(
      "<p>Get in a round with our NEW happy hour 2 for &pound;9 on every pint</p>",
    );
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toContain("offer-not-a-menu-price");
  });

  it("refuses a range floor, because nothing is sold at it", () => {
    const reading = readVenueDrinkPrices("<p>Wines by the glass from &pound;5.50</p>");
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toContain("offer-not-a-menu-price");
  });

  it("refuses a plate, checked after the drink word", () => {
    const reading = readVenueDrinkPrices("<p>Steak and a pint of ale &pound;16.99</p>");
    expect(reading.kept).toEqual([]);
  });

  it("holds each drink to its own band, so a fair cocktail is not an impossible pint", () => {
    expect(readVenueDrinkPrices("<p>Pint of lager &pound;16.00</p>").drops).toContain(
      "outside-category-band",
    );
    expect(readVenueDrinkPrices("<p>Espresso martini cocktail &pound;14.00</p>").kept).toHaveLength(1);
  });

  it("withholds every price on a draught line containing half measures", () => {
    const reading = readVenueDrinkPrices(
      "<p>Draft beer Pilsner Half &pound;2.50 &pound;5.00 Peroni Half &pound;3.55 &pound;7.10</p>",
    );
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toEqual(Array(4).fill("half-measure-not-a-pint"));
  });

  it("takes the second figure of a slash pair, because the first is the half", () => {
    const reading = readVenueDrinkPrices(
      "<p>Draught Guinness 4.3% &pound;2.30/&pound;4.60 Pravha 4% &pound;2.35/&pound;4.70 Madri 4.6% &pound;2.50/&pound;5.00 Atlantic Pale Ale &pound;2.30/&pound;4.80</p>",
    );
    expect(reading.kept.map((row) => row.priceGbp)).toEqual([4.6, 4.7, 5, 4.8]);
  });

  it("withholds all figures beside a 1/2 pint when the line never says half", () => {
    const reading = readVenueDrinkPrices(
      "<p>Paulaner Lager Helles 4.9% 1/2 Pint &pound;4.05 Sierra Nevada IPA 4.2% 1/2 Pint &pound;4.20 Pint &pound;6.50</p>",
    );
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toEqual(Array(3).fill("half-measure-not-a-pint"));
  });

  it("takes the pint column of a half|pint table pair", () => {
    const reading = readVenueDrinkPrices("<p>Estrella Damm £4.00 | £6.80</p>");
    expect(reading.kept.map((row) => row.priceGbp)).toEqual([6.8]);
    expect(reading.drops).toContain("half-measure-not-a-pint");
  });
});

describe("whether a page is a drinks list at all", () => {
  it("refuses a page stating one or two, which is what a banner states", () => {
    const banner = readVenueDrinkPrices("<p>Cask ale &pound;5.50 and a glass of wine &pound;7.00</p>");
    expect(banner.kept.length).toBeLessThan(MIN_PRICED_LINES_FOR_LIST);
    expect(pageStatesADrinksList(banner)).toBe(false);
  });
});

describe("whether an estate page may speak for one pub", () => {
  it("refuses an estate page that names no pub", () => {
    expect(pageMayPriceThisPub("https://brewersfayre.co.uk/", { name: "Loggans Moor" }, 27)).toBe(
      false,
    );
  });

  it("refuses a pub whose name is too short to identify anything", () => {
    expect(pageMayPriceThisPub("https://chain.co.uk/pubs/the-x/menu", { name: "The X" }, 9)).toBe(false);
  });
});

// A HOST WITH ONE MATCHED PUB IS NOT A HOST WITH ONE PUB. Both cases were found
// on 1 Nov 2026, each on a host the snapshot gave one pub.
describe("whether a page names another branch of the pub's chain", () => {
  const botanist = {
    name: "The Botanist Gas Street Basin",
    locality: "Birmingham",
    address: "12, Bridge Street, Birmingham, B1 2JR",
    website: "https://thebotanist.uk.com/locations/gas-street-basin-birmingham",
  };

  it("refuses the Barnsley page for the Birmingham Botanist, though the host has one pub", () => {
    const page = "https://thebotanist.uk.com/locations/barnsley/whats-on";
    expect(pageNamesAnotherBranch(page, botanist)).toBe(true);
    expect(pageMayPriceThisPub(page, botanist, 1)).toBe(false);
    expect(pageMayPriceThisPub(page, { name: botanist.name }, 1)).toBe(false);
  });

  it("reads a county-first chain path by the pub it names, however the URL spells it", () => {
    expect(pageNamesAnotherBranch("https://www.greeneking.co.uk/pubs/mid-glamorgan/court-house/menu", { name: "The Courthouse" })).toBe(false);
    expect(pageNamesAnotherBranch("https://www.greeneking.co.uk/pubs/lancashire/taps/menu", { name: "The Taps" })).toBe(false);
    expect(pageNamesAnotherBranch("https://www.greeneking.co.uk/pubs/somerset/saracens-head/menu", { name: "Saracen's Head Tavern" })).toBe(false);
    expect(pageNamesAnotherBranch("https://www.greeneking.co.uk/pubs/kent/compasses/menu", { name: "The Granta" })).toBe(true);
  });
});

describe("which links a crawler may follow", () => {
  it("refuses another site, however plausible the path", () => {
    expect(isLikelyMenuUrl("https://someone-else.co.uk/drinks", "https://thecrown.co.uk")).toBe(false);
  });
});

// A SPIRITS LIST STATES THE SERVE, not the spirit, and one figure over two
// drinks belongs to neither. These are the two lines a Staffordshire pub's own
// drinks menu published on 2026-09-04, which reached the bundle as a £7.00
// Pepsi and a £7.25 pint before this rule existed.
describe("a figure priced over a spirit and its mixer", () => {
  const read = (text: string) => readVenueDrinkPrices(`<p>${text}</p>`);

  it("drops a serve whose nearest drink word is the mixer", () => {
    const line =
      "Dead Man's Fingers Coconut With Pepsi Max Tropical flavours and a smooth twist of coconut. £7.00 Sailor Jerry With Britvic Ginger Ale The original spiced rum.";
    expect(read(line).kept).toEqual([]);
    expect(read(line).drops).toContain("mixer-serve-not-one-drink");
  });

  it("does not read a bitter lemon mixer as a pint", () => {
    const line = "Bosford Rose Pink, soft and sweet. Try with Britvic Bitter Lemon. £7.25";
    const reading = read(line);
    expect(reading.kept.filter((row) => row.category === "beer")).toEqual([]);
  });
});

// A rendered page reaches the reader as Markdown. The Lvls drinks page, read
// through the rendered lane on 2026-10-17, stored "#### Coke / Diet Coke 330ml
// glass bottle" beside the document lane's "Coke / Diet Coke 330ml glass bottle",
// and a Stratford pub's event banner was read out of its own link syntax.
describe("a page that reaches the reader as Markdown", () => {
  const menu = `### SOFT DRINKS

#### Coke / Diet Coke 330ml glass bottle

£3.50

#### Fentimans Ginger Beer

**£3.80**

#### J2O Apple \\& Mango

£3.20

#### [Seedlip Garden](https://example.pub/seedlip) and tonic

£6.50

[![£6 Margarita Monday](https://example.pub/banner.jpg)](https://example.pub/whats-on/6-margarita-monday/)
`;

  it("reads an image as no words at all, so its alt text states no price", () => {
    expect(pageText(menu)).not.toContain("Margarita");
    expect(pageText(menu)).toContain("Seedlip Garden and tonic");
    expect(readVenueDrinkPrices(menu).kept.some((row) => row.priceGbp === 6)).toBe(false);
  });
});

describe("a Markdown menu that prints each price on its own line", () => {
  const fixture = (name: string) => readFileSync(path.join(process.cwd(), "__tests__/fixtures/menus", name), "utf8");
  const priced = (markdown: string) =>
    readVenueDrinkPrices(markdown, "text").kept.map((row) => [row.drinkLabel, row.category, row.priceGbp]);

  it("names each cocktail by the line above its price, not by its ingredients", () => {
    const reading = readVenueDrinkPrices(fixture("coach-and-horses-greenwich.md"), "text");
    expect(pageStatesADrinksList(reading)).toBe(true);
    expect(priced(fixture("coach-and-horses-greenwich.md"))).toEqual(expect.arrayContaining([
      ["Aperol Spritz", "cocktail", 11],
      ["Negroni", "cocktail", 11],
      ["Margarita", "cocktail", 12.5],
    ]));
    expect(reading.kept.some((row) => row.drinkLabel === "Pimms and lemonade")).toBe(false);
    const linewise = extractVenueDrinkPrices(fixture("coach-and-horses-greenwich.md"));
    expect(linewise).toContainEqual({ drinkName: "Negroni", category: "cocktail", priceGbp: 11 });
  });

  it.each([
    ["Beers", "Guinness pint", "Roasted malt, 0.0 AF", "5.50"],
    ["Beers", "Guinness pint", "Smooth stout; 330ml bottle", "4.50"],
    ["Beers", "Guinness pint", "Smooth stout|with a burger", "4.50"],
    ["Gin", "Gordon's Gin", "With Britvic ginger ale", "7.00"],
    ["Drinks", "Pimms and lemonade", "", "6.30"],
    ["Beers", "Guinness", "330ml bottle", "4.50"],
    ["Beers", "Guinness Draught", "Stout\n\n440ml can", "4.50"],
    ["Beers", "Guinness", "Happy hour 5-7pm", "6.40"],
    ["Beers", "Guinness pint", "With a burger", "6.20"],
    ["Beers", "Guinness 0.0%", "", "5.50"],
    ["Wines", "House red", "", "7.00"],
    ["Cocktails", "Negroni", "non\\-alcoholic", "8.00"],
    ["Cocktails", "Manhattan", "Maker's Mark bourbon, Martini Rosso, bitters", "10.00"],
  ])("withholds the split price for %s / %s / %s", (heading, name, description, price) => {
    for (const marker of ["", "* ", "- ", "+ "]) {
      const menu = [`## ${heading}`, name, description, `${marker}£${price}`].filter(Boolean).join("\n\n");
      expect(priced(menu)).toEqual([]);
      expect(extractPintPrices(menu)).toEqual([]);
    }
  });

  it.each([
    "0%", "0.0", "0.0%", "AF", "alcohol-free", "alcohol free", "non-alcoholic",
    "low alcohol", "low-alcohol", "mocktail", "virgin", "low\nalcohol", "Smooth; finish", "Smooth | finish",
    "330ml", "25cl", "ml", "cl", "pint", "half", "½", "bottle", "can", "glass",
    "schooner", "measure", "jug", "pitcher", "burger", "with a snack", "served with prosecco",
    "Happy hour", "deal", "2 for 1", "offer", "non\\-alcoholic", "alcohol\\-free",
    "[non-alcoholic](https://example.com)", "**non-**alcoholic", "low\\-alcohol",
    "Smooth\\; finish", "Smooth \\| finish", "**330**ml", "**bur**ger", "**of**fer",
    "![decoration](https://example.com/image)non\\-alcoholic",
  ])("withholds a cocktail join with the description qualifier %s anywhere", (qualifier) => {
    for (const description of [qualifier, `Gin, vermouth and aromatic bitters, ${qualifier}`,
      `Gin, vermouth\n\n${qualifier}`, `${qualifier}\n\nGin, vermouth`]) {
      for (const marker of ["", "* ", "- ", "+ "]) {
        const menu = `## Cocktails\n\nNegroni\n\n${description}\n\n${marker}£11.00`;
        expect(priced(menu)).toEqual([]);
        expect(extractPintPrices(menu)).toEqual([]);
      }
    }
  });

  it("leaves successive split pint prices unjoined", () => {
    const menu = "## Beers\n\nGuinness pint\n\nRoasted malt\n\nSmooth finish\n\n* £6.20"
      + "\n\nMadri pint\n\nCrisp lager\n\n* £6.40";
    expect(priced(menu)).toEqual([]);
    expect(extractPintPrices(menu)).toEqual([]);
    expect(extractVenueDrinkPrices(menu)).toEqual([]);
  });

  it("never takes an ingredient line as the drink's name", () => {
    expect(priced("## Cocktails\n\nNegroni\n\nCampari, gin, vermouth\n\n* £11.00")).toEqual([["Negroni", "cocktail", 11]]);
    const listed = "## Cocktails\n\nNegroni\n\nCampari, gin, vermouth\n\n* £11.00\n\nMargarita\n\nTequila, lime\n\n* £12.00\n\n"
      + "Mojito\n\nRum, mint\n\n* £10.50\n\nPaloma\n\nTequila, grapefruit\n\n* £11.50";
    for (const [label] of priced(listed)) expect(["Negroni", "Margarita", "Mojito", "Paloma"]).toContain(label);
    expect(priced(listed)).toHaveLength(4);
  });

  it("leaves a wine with glass, glass and bottle prices unpriced, because no measure says which is which", () => {
    const wines = priced(fixture("betjeman-arms-st-pancras.md")).filter(([, category]) => category === "wine");
    expect(wines).toEqual([]);
  });

  it("does not price a dish because its price also sits on its own line", () => {
    const labels = priced(fixture("coach-and-horses-greenwich.md")).map(([label]) => label);
    for (const dish of ["Minute Steak", "Fish Finger", "BLT"]) expect(labels).not.toContain(dish);
  });
});

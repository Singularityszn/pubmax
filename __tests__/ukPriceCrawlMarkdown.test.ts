import { describe, expect, it } from "vitest";
import { findUkPriceCandidates, pageStatesADrinksList, readVenueDrinkPrices } from "@/lib/harvest/ukPriceCrawl";

// Exact price lines from The Eagle's permission-checked PDF read on 13 October 2026.
const eagleMarkdown = `Fig Negroni................................ **_£13.5_**
Plymouth Gin, Campari, Fig Liqueur

Negroni 0.0 AF.................... **_£10.5_**
Tanqueray 0.0%, Lyre’s Italian Spritz
0.0%, Three Spirit Livener 0.0%
*(46 kcal)*`;

describe("published menu markdown", () => {
  it("rejects food containing a drink name at admission", () => {
    expect(readVenueDrinkPrices("Fanta cake £5\nGin cake £6\nCoke cake £4").kept).toEqual([]);
  });

  it("retains the governing section across named items and ends it at food", () => {
    const menu = `Whisky
Yamazaki 12 Years £10.50
Bardstown Discovery Series #8 £15
Evan Williams Black Label £5.40
Desserts
Fanta cake £5`;
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, category, priceGbp }) =>
      [drinkLabel, category, priceGbp])).toEqual([
      ["Yamazaki 12 Years", "whisky", 10.5],
      ["Bardstown Discovery Series #8", "whisky", 15],
      ["Evan Williams Black Label", "whisky", 5.4],
    ]);
  });

  it("rejects dish prices even when a garnish or the next dish names a drink", () => {
    const menu = `**Sausage rolls |** BBQ sauce … £8

**Classic scotch egg** | Piccalilli, rocket … £9

**Bangers & mash** | Mashed potatoes, seasonal veg, red wine gravy … £17`;
    expect(readVenueDrinkPrices(menu).kept).toEqual([]);
  });

  it("pairs each price with its following glass size and the wine above the list", () => {
    const menu = `#### Organic Verdejo

Castillo de Mureva Organic Verdejo, Spain

£25.25 – Bottle, £8.85 – 250ml, £6.60 – 175ml, £5.60 – 125ml

#### Malbec

Portillo Malbec, Uco Valley, Menoza, Argentina

£31.95 – Botlle, £10.85 – 250ml, £8.00 – 175ml, £7.00 – 125ml`;
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, servingSize, priceGbp }) =>
      [drinkLabel, servingSize, priceGbp])).toEqual([
      ...[8.85, 6.6, 5.6].map((price, index) =>
        ["Castillo de Mureva Organic Verdejo, Spain", ["250ml", "175ml", "125ml"][index], price]),
      ...[10.85, 8, 7].map((price, index) =>
        ["Portillo Malbec, Uco Valley, Menoza, Argentina", ["250ml", "175ml", "125ml"][index], price]),
    ]);
  });

  it("ends the printed pint measure at the next heading and keeps bottle labels separate", () => {
    const menu = `### Pints

Carling £2.60

Fosters £2.55

### Bottles

Smirnoff Ice £2.55

Magners £3.30

Small wines £2.80

Becks Blue £2.00`;
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, category, servingSize }) =>
      [drinkLabel, category, servingSize])).toEqual([
      ["Carling", "beer", "pint"], ["Fosters", "beer", "pint"],
      ["Becks Blue", "alcohol-free", undefined],
    ]);
  });

  it("does not take a soft drink price from a neighbouring sour on a packaged beer list", () => {
    const menu = `## CANS & BOTTLES

GUESS THE HOP A/B/C (SIREN) |Single Hop Hazy Pale| 5.5% - £5.50

RAZZLE DAZZLE (BIANCA ROAD) |Raspberry Peach Lemonade Sour| 3.5% - £3.00`;
    expect(readVenueDrinkPrices(menu).kept).toEqual([]);
  });

  it("keeps the named glass price without guessing volumes for unlabelled columns", () => {
    const menu = `White Wine (7)
Organic Pinot Grigio, Riff, Italy
Mouth-watering fresh with gentle fruit flavours of green apple and citrus fruit, & notes of honey, 11.5%
glass £6.10  / £7.10  / £9.05
bottle £24.50

Red Wine (7)
Douro DOC, Ribeira
Elegant aromas of blackberry and black plum, balanced with a long fruity finish, 13.0%
glass £5.10  / £6.10  / £7.60
bottle £21.50`;
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, priceGbp, servingSize }) =>
      [drinkLabel, priceGbp, servingSize])).toEqual([
      ["Organic Pinot Grigio, Riff, Italy", 6.1, undefined],
      ["Douro DOC, Ribeira", 5.1, undefined],
    ]);
  });

  it("does not attach a missing wine name or a conflicting serving to a price", () => {
    expect(readVenueDrinkPrices("Wines\n£8 – 250ml, £6 – 175ml, £5 – 125ml").kept).toEqual([]);
    const pours = readVenueDrinkPrices("### Pints\nCarling 330ml £4\n### Bottles\nFosters £4");
    expect(pours.kept).toEqual([]);
    expect(readVenueDrinkPrices("Carling £3").kept[0]?.servingSize).toBe("unknown");
  });

  it("reads each named glass before a colon and stops at the bottle", () => {
    const menu = "##### La Lejania Merlot 175ml : £7.00 | 250ml : £10.00 | Bottle : £27.50";
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, servingSize, priceGbp }) =>
      [drinkLabel, servingSize, priceGbp])).toEqual([
      ["La Lejania Merlot", "175ml", 7], ["La Lejania Merlot", "250ml", 10],
    ]);
  });

  it("uses the parent heading for a named price but stops at a sibling section", () => {
    const menu = `### Shots
###### FIREBALL
£3.75
###### BABY STOUT
£3.75
###### CHERRY KOLA
£3.15
### Soft Drinks
###### FANTA ORANGE (330ml)
£3.20
###### OASIS CITRUS PUNCH
£2.95
### Bar snacks
###### Mini Pies
£3.15`;
    expect(readVenueDrinkPrices(menu).kept.map(({ category, priceGbp }) => [category, priceGbp]))
      .toEqual([["shot", 3.75], ["shot", 3.75], ["shot", 3.15], ["soft-drink", 3.2], ["soft-drink", 2.95]]);
  });

  it.each([
    ["Madri pint £6.50.", "beer", 6.5],
    ["House red wine 175ml £7.50.", "wine", 7.5],
  ])("accepts a terminal full stop in %s", (menu, category, priceGbp) => {
    expect(readVenueDrinkPrices(menu).kept).toEqual([
      expect.objectContaining({ category, priceGbp }),
    ]);
    expect(readVenueDrinkPrices(menu.replace(/\.$/, "0")).kept).toEqual([]);
    expect(readVenueDrinkPrices(menu.replace(/\.$/, ".1")).kept).toEqual([]);
  });

  it("retains every stated decimal without taking a whole-pound prefix", () => {
    expect(findUkPriceCandidates(eagleMarkdown).map(({ verbatim, priceGbp }) => ({ verbatim, priceGbp })))
      .toEqual([
        { verbatim: "£13.5", priceGbp: 13.5 },
        { verbatim: "£10.5", priceGbp: 10.5 },
      ]);
    expect(findUkPriceCandidates("Coke **_£5.35_**").map((row) => row.priceGbp)).toEqual([5.35]);
    expect(findUkPriceCandidates("Coke £5.350")).toEqual([]);
  });

  it("keeps the priced cocktail title instead of the markdown price wrapper", () => {
    expect(readVenueDrinkPrices(eagleMarkdown).kept.map(({ drinkLabel, category, priceGbp }) => (
      { drinkLabel, category, priceGbp }
    ))).toEqual([
      { drinkLabel: "Fig Negroni", category: "cocktail", priceGbp: 13.5 },
    ]);
    expect(readVenueDrinkPrices(eagleMarkdown).drops).toContain("outside-category-band");
    expect(readVenueDrinkPrices("Negroni 0.0 AF **_£7.5_**").kept).toEqual([
      expect.objectContaining({ drinkLabel: "Negroni 0.0 AF", category: "alcohol-free", priceGbp: 7.5 }),
    ]);
  });

  it("rejects a detached wrapped price instead of pricing the preceding ingredients", () => {
    const reading = readVenueDrinkPrices(`Cranberry & Mint...........................................
Cranberry, Moroccan & English Mint, Fever-Tree
Ginger Ale *(93kcal)*

**_£5.35_**`);
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toContain("item-name-ambiguous");
  });

  it("does not assign a named markdown drink its ingredient's category", () => {
    const reading = readVenueDrinkPrices(`Yuzu Honeybee................... **_£13.5_**
Jameson Irish Whiskey, Beesou
Honey Aperitif, Yuzu Sherbet,
Fever-Tree Ginger Ale`);
    expect(reading.kept).toEqual([]);
    expect(reading.drops).toContain("no-category-word-nearby");
  });
});

describe("food and drinks on a mixed menu", () => {
  it("refuses a food menu, however many drink words it happens to carry", () => {
    const foodMenu = readVenueDrinkPrices(`
      <p>Guinness Rarebit on Toast Chilli, Garlic / 660 Kcal &pound;7.00</p>
      <p>Guinness branded pint glass &pound;6.00</p>
      <p>Guinness chocolate mousse &pound;7.50</p>
      <p>Crab cocktail &pound;14.90</p>
      <p>Prawn cocktail &pound;10.50</p>
      <p>Calamari lightly cooked in batter &pound;11.50</p>
      <p>Beef and ale pie, served with chips &pound;18.00</p>
      <p>Soup of the day with artisan bread &pound;8.00</p>
      <p>Draught lager pint &pound;5.80</p>`);
    expect(foodMenu.kept.map((row) => row.priceGbp)).toEqual([5.8]);
    expect(pageStatesADrinksList(foodMenu)).toBe(false);
  });

  it("keeps food section prices out of the drinks list even when the name is a drink", () => {
    const reading = readVenueDrinkPrices(`
      <h2>Puddings</h2><p>Espresso &pound;6.00</p>
      <h2>Draught beers</h2><p>Guinness pint &pound;7.50</p>`, "html");
    expect(reading.kept.map(({ drinkLabel, priceGbp }) => [drinkLabel, priceGbp])).toEqual([["Guinness pint", 7.5]]);
  });

  it("cannot use a neighbouring pint to price an unidentified item", () => {
    const reading = readVenueDrinkPrices("<p>Guinness pint £7.50</p><p>Souvenir keyring £5.00</p>", "html");
    expect(reading.kept.map(({ priceGbp }) => priceGbp)).toEqual([7.5]);
    const taps = readVenueDrinkPrices("<h2>Draught</h2><p>Old Peculier £6.00</p>", "html");
    expect(taps.kept.map(({ drinkLabel, priceGbp }) => [drinkLabel, priceGbp])).toEqual([["Old Peculier", 6]]);
  });
});

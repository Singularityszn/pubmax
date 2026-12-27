import { describe, expect, it } from "vitest";
import { chainPintReadingFromUk, cheapestStatedPint } from "@/lib/harvest/chainMenuPrices";
import { extractPintPrices } from "@/lib/harvest/tavilyPintPrices";
import { findUkPriceCandidates, pageStatesADrinksList, readVenueDrinkPrices } from "@/lib/harvest/ukPriceCrawl";

// Exact price lines from The Eagle's permission-checked PDF read on 13 October 2026.
const eagleMarkdown = `Fig Negroni................................ **_£13.5_**
Plymouth Gin, Campari, Fig Liqueur

Negroni 0.0 AF.................... **_£10.5_**
Tanqueray 0.0%, Lyre’s Italian Spritz
0.0%, Three Spirit Livener 0.0%
*(46 kcal)*`;

describe("published menu markdown", () => {
  it("recognises whole shot names without reclassifying longer beer names", () => {
    const menu = "Pink Stout\n£4.20\nBABY STOUT £3.85\nMini Beer £3.90\nbaby guinness £5\nBaby Guinness 25ml £5\nSession Pink Stout £6";
    expect(readVenueDrinkPrices(menu).kept.map((row) => row.category))
      .toEqual(["shot", "shot", "shot", "shot", "shot", "beer"]);
  });

  it("rejects food containing a drink name at admission", () => {
    expect(readVenueDrinkPrices("Fanta cake £5\nGin brownie £6\nGin marinated olives £5\nCoke cake £4").kept).toEqual([]);
    for (const item of ["Guinness ice cream", "Gin sorbet", "Stout cheesecake", "Coffee affogato", "Cyder battered onion rings"]) {
      expect(readVenueDrinkPrices(`Small plates\n${item} £6`).kept).toEqual([]);
    }
    for (const drink of ["Apple Pie Moonshine whisky", "Salted Caramel vodka", "Chocolate Stout", "Vanilla Porter",
      "Pint of Chocolate Brownie Stout", "Pint of Jaffa Cake Stout", "Pint of Apple Crumble Cider",
      "Salted Caramel Cheesecake Martini"]) {
      expect(readVenueDrinkPrices(`${drink} £6`).kept).toHaveLength(1);
    }
  });

  it("retains the original named drink prices when a flattened list has several items", () => {
    const menu = "### GIN Arber - Arboretum £4.50 Hendricks £5 Engine Pure Organic £6";
    expect(readVenueDrinkPrices(menu).kept.map(({ priceGbp }) => priceGbp)).toEqual([4.5, 5, 6]);
  });

  it("rejects dish names beside a whisky word in the same menu block", () => {
    const menu = [
      "## Our Menu",
      "#### Trio of Oysters £12.00",
      "Trio of Oysters with shallot vinaigrette, Edradour whisky, tabasco and lemon",
      "#### Garlic & parsley focaccia £6.50",
      "#### Shetland Mussels £12.95",
      "#### Haggis, neeps & tatties £10.95",
      "#### King prawns £11.95",
      "#### Seafood linguine £19.95",
      "#### Peppercorn / whisky sauce £3.00",
      "#### Garlic & spring onion mash £5.00",
      "#### Tiramisu Semifreddo £9.50",
      "#### Honey and malt whisky dark chocolate ganache £9.50",
    ].join("\n");
    expect(readVenueDrinkPrices(menu).kept).toEqual([]);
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

  it("keeps a food subsection closed to dishes named after drinks", () => {
    const menu = "Food\nSmall plates\nGuinness mousse £6\nDrinks\nGuinness £6.20";
    const reading = readVenueDrinkPrices(menu);
    expect(reading.drops).toEqual(["food-word-nearby"]);
    expect(reading.kept.map((row) => row.priceGbp)).toEqual([6.2]);
  });

  it("keeps the pint heading across names and descriptions until the next section", () => {
    const menu = "Pints\nGuinness\n£6.20\nLight and fresh\nCarling £6.40\nOn Draught\nPeroni £5";
    const reading = readVenueDrinkPrices(menu);
    expect(reading.kept.map((row) => row.servingSize)).toEqual(["pint", "pint", "unknown"]);
    expect(cheapestStatedPint(chainPintReadingFromUk(reading))).toBe(5);
    expect(extractPintPrices(menu).map((row) => row.priceGbp)).toEqual([6.2, 6.4]);
  });

  it("retains the explicit Pints unit and ends it at Bottles", () => {
    const menu = "### Pints\n\nCarling £2.60\n\nFosters £2.55\n\n### Bottles\n\nGuinness £3";
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, servingSize }) =>
      [drinkLabel, servingSize])).toEqual([["Carling", "pint"], ["Fosters", "pint"], ["Guinness", "bottle"]]);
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
    expect(pours.kept.map((row) => row.servingSize)).toEqual(["330ml", "bottle"]);
    expect(readVenueDrinkPrices("Carling £3").kept[0]?.servingSize).toBe("unknown");
  });

  it("reads each named glass before a colon and stops at the bottle", () => {
    const menu = "##### La Lejania Merlot 175ml : £7.00 | 250ml : £10.00 | Bottle : £27.50";
    expect(readVenueDrinkPrices(menu).kept.map(({ drinkLabel, servingSize, priceGbp }) =>
      [drinkLabel, servingSize, priceGbp])).toEqual([
      ["La Lejania Merlot", "175ml", 7], ["La Lejania Merlot", "250ml", 10],
    ]);
  });

  it("rejects unnamed prices and food under a snack heading", () => {
    const menu = "### Bar Snacks\nChorizo £6.25\nMini Pies £6.25\nScotch Egg £6.25\nCrispy Smashed Potatoes £6.05";
    expect(readVenueDrinkPrices(menu).kept).toEqual([]);
    expect(readVenueDrinkPrices("Wine\n125ml £6 / £8 / £10").kept).toEqual([]);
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

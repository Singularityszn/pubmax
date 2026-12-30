import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { venueMenuNote } from "@/lib/menuTerms";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";

const sourcePint = {
  venueId: "venue-ie-w237752111", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html",
  observedAt: "2026-12-25", category: "beer", drinkLabel: "Guinness", priceEur: 7, servingSize: "Pint",
};

it("keeps named Irish menu drinks without accepting a timed or conditional price", () => {
  for (const [category, servingSize, drinkLabel] of [
    ["beer", "Pint", "WAYWARD SUN"],
    ["whisky", "35.5ml", "Green Spot 7-9 Year Old"],
    ["whisky", "35.5ml", "Nikka from the Barrel - Blended"],
    ["wine", "Bottle", "2021 Stéphane Ogier, ‘Mon Village’, Côte-Rôtie (v)"],
    ["cocktail", undefined, "Lugh Celtic God, Master Warrior of the Sun"],
    ["wine", undefined, "Vigneti Cenci, ‘La Via della Seta’ Satèn Brut, Franciacorta, Italy (v) (o)"],
  ]) {
    const row = { ...sourcePint, category, servingSize, drinkLabel };
    expect(iePriceRow(row)?.drinkLabel, drinkLabel).toBe(drinkLabel);
    expect(iePriceRow({ ...row, sourceSection: "Mon 7-9" })).toBeNull();
    expect(iePriceRow({ ...row, drinkLabel: `${drinkLabel} with a meal` })).toBeNull();
  }
});

it("rejects disputed servings and offers before updating the public Irish price bundle", () => {
  const root = mkdtempSync(path.join(tmpdir(), "irish-price-batch-"));
  try {
    const input = path.join(root, "data/ie_prices/batches");
    const output = path.join(root, "public/data/ie_prices/rows.json");
    mkdirSync(input, { recursive: true });
    const run = () => spawnSync(process.execPath, [path.resolve("scripts/build_ie_price_bundle.mjs")], {
      cwd: root, encoding: "utf8",
    });
    const unmeasured = { ...sourcePint, originalServing: null, servingSize: undefined };
    const pintGlass = { ...sourcePint, sourceSection: "Draught", originalServing: "Pint", package: "Glass" };
    const outlets = [
      "No surcharge", "No supplement", "Main bar (no surcharge)", "Terrace (no surcharge)", "Bar - no supplement",
      "Main Bar + Terrace", "Main Bar + 1st Floor", "Ground Floor + 1st Floor", "Terrace + 12th Floor",
    ];
    const bottles = ["Btl", "Btls", "Long Neck Bottle", "Long Neck Btl", "Stubby Bottle"];
    const volumes = ["568ml", "20 fl oz", "56.8 cl", "0.568 L", "568 millilitres", "Pint", "1 pt"];
    const names = [
      "Banana Split Stout", "Banana Split (Stout)", "Banana Split - Stout", "Banana Split (5.2% ABV) Stout",
      "Stout (Banana Split)", "Split Decision IPA", "Glass Half Full IPA", "Nip and Tuck IPA",
      "Nip & Tuck IPA", "After Hours Pale Ale", "Addison IPA",
    ];
    const controls = [
      sourcePint,
      ...outlets.map((sourceOutlet) => ({ ...sourcePint, sourceOutlet })),
      { ...pintGlass, drinkLabel: "Guinness Pint (Glass)" },
      { ...pintGlass, drinkLabel: "Guinness 568ml (Glass)" },
      { ...sourcePint, sourceSection: "Draught", drinkLabel: "Guinness 568ml (Glass)", servingSize: "Draught" },
      ...volumes.map((unit) => ({ ...unmeasured, sourceSection: "Draught", drinkLabel: `Guinness ${unit} (Glass)` })),
      ...names.map((drinkLabel) => ({ ...unmeasured, sourceSection: "Draught", drinkLabel })),
      ...names.map((drinkLabel) => ({ ...sourcePint, sourceSection: "Draught", drinkLabel, originalServing: "Pint" })),
      { ...sourcePint, sourceSection: "Draught", drinkLabel: "Split Decision IPA", originalServing: "Pint", package: "Draught" },
      { ...unmeasured, drinkLabel: "Guinness Long Neck", sourceSection: "Bottled Beers" },
      { ...unmeasured, category: "cocktail", drinkLabel: "Banana Split", sourceSection: "Cocktails" },
      { ...unmeasured, category: "alcohol-free", drinkLabel: "Banana Split", sourceSection: "Mocktails" },
      { ...unmeasured, drinkLabel: "Guinness Glass", sourceSection: "Glasses" },
      { ...sourcePint, category: "wine", drinkLabel: "Merlot", sourceSection: "Wine by the Glass & Bottle",
        originalServing: "175ml", servingSize: "175ml", package: "Glass" },
      { ...sourcePint, sourceSection: "Bottled Beers", originalServing: "330ml", servingSize: "Glass" },
      ...bottles.map((unit) => ({ ...sourcePint, drinkLabel: `Guinness 568ml ${unit}`,
        originalServing: "568ml", servingSize: "568ml" })),
    ];
    writeFileSync(path.join(input, "2026-12-25.jsonl"), controls.map((row) => JSON.stringify(row)).join("\n"));
    const accepted = run();
    expect(accepted.status, accepted.stderr).toBe(0);
    const before = readFileSync(output, "utf8");
    const { rows } = JSON.parse(before);
    expect(rows).toEqual(controls);
    expect(rows.map(iePriceRow)).toMatchObject([
      { servingSize: "Pint" }, ...outlets.map(() => ({ servingSize: "Pint" })),
      { servingSize: "Pint (Glass)" }, { servingSize: "Pint (Glass)" },
      { servingSize: "Pint", assumedPint: true },
      ...volumes.map(() => ({ servingSize: "Pint", assumedPint: true })),
      ...names.map((drinkLabel) => ({ drinkLabel, servingSize: "Pint", assumedPint: true })),
      ...names.map((drinkLabel) => ({ drinkLabel, servingSize: "Pint" })),
      { drinkLabel: "Split Decision IPA", servingSize: "Pint" },
      { servingSize: "bottle" }, { drinkLabel: "Banana Split", category: "cocktail" },
      { drinkLabel: "Banana Split", category: "alcohol-free" }, { servingSize: "Glass" },
      { servingSize: "175ml (Glass)" }, { servingSize: "330ml (Glass)" },
      ...bottles.map(() => ({ servingSize: "568ml" })),
    ]);
    const source = path.join(input, "2026-12-26.jsonl");
    for (const fields of [
      { priceColumn: 1, sourceSection: "Match day prices" }, { priceColumn: 1, originalServing: "Half pint" },
      { sourceSection: "During live matches" }, { sourceSection: "2 pints for €8" }, { menuOnly: "true" },
      { servingSize: "2 pints" }, { servingSize: "2 cans" }, { originalServing: "3 bottles" },
      { sourceOutlet: "Members only", sourceSection: "Draught" },
      { sourceOutlet: "Add a pint for €3" }, { sourceOutlet: "Add Guinness for 3.50" },
      ...["+3", "+3.50", "+ 3,50", "+€3.50", "+ EUR 3", "+ 50c"]
        .map((amount) => ({ sourceOutlet: `Bar + 2nd Floor ${amount}` })),
      ...["Add Guinness", "Upgrade to Guinness", "Upgrade to Guinness +€3.50", "Guinness +€3.50", "Guinness +3.50"]
        .flatMap((text) => [{ sourceOutlet: text, priceEur: 3.5 }, { drinkLabel: text, priceEur: 3.5 }]),
      ...["Add Guinness Stout", "Add Guinness Stout to any main", "Guinness Stout to any main",
        "Add Water IPA", "Add Water (IPA)", "Brewery - Add Water IPA", "Add Water IPA (Pint €7)",
        "After Hours Pale Ale +€3.50", "After Hours Pale Ale add-on", "After Hours Pale Ale to any main"]
        .map((drinkLabel) => ({ drinkLabel, priceEur: 3.5 })),
      { drinkLabel: "Nip & Tuck IPA (Nip)" },
      { drinkLabel: "Guinness 568ml Long Neck Bottle", servingSize: "568ml", sourceOutlet: "Upgrade to Guinness" },
      ...["Add a pint", "Add a pint +3.50", "Add a pint + 3,50", "Add Guinness +3.50",
        "No surcharge (members only)", "Terrace (no surcharge) members only", "Bar - no supplement, €2 surcharge"]
        .map((sourceOutlet) => ({ sourceOutlet, priceEur: 3.5 })),
      { drinkLabel: "Guinness (add a pint for 3 euro)" },
      { priceColumn: null }, { sourceSection: "Pint × 2 €8" }, { sourceSection: "With valid event ticket" },
      { package: "Draught (members only)" }, { servingSize: "Pint after 8pm" },
      ...["Guinness (meal supplement)", "Guinness add-on", "Guinness Long Neck", "Guinness Stubby", "Guinness Multipack", "Guinness Glass"]
        .map((drinkLabel) => ({ drinkLabel, sourceSection: "Beer", originalServing: null, servingSize: undefined })),
      { sourceSection: "Bottled Beers", originalServing: "Pint", servingSize: "Glass" },
      { ...pintGlass, drinkLabel: "Guinness Pint (Glass)", sourceSection: "Cans" },
      { ...pintGlass, drinkLabel: "Guinness Nip" },
      { ...pintGlass, drinkLabel: "Guinness (Long Neck) Stout" },
      { ...pintGlass, drinkLabel: "Heineken (Long Neck, Lager)" },
      { ...pintGlass, drinkLabel: "Guinness Stubby Lager" },
      { sourceSection: "Draught", drinkLabel: "Guinness Long Neck - Lager", servingSize: "Pint" },
      { ...pintGlass, drinkLabel: "Banana Split (Split)" },
      ...["Guinness (Long Neck) - ABV 4.2%", "Guinness Long Neck (Imported)", "Guinness (Glass) - ABV 4.2%",
        "Guinness Stubby (Imported)", "Guinness (Nip) - ABV 4.2%", "Glass of Guinness", "Guinness Nip 568ml",
        "Glass Half Full IPA (Long Neck)", "Nip and Tuck IPA (Stubby)"]
        .map((drinkLabel) => ({ ...unmeasured, sourceSection: "Draught", drinkLabel })),
      ...["Guinness (Split)", "Guinness Split", "Banana Split (Long Neck)", "Split Decision IPA (Long Neck)",
        "Guinness (Split) - ABV 4.2%", "Guinness Split 568ml", "Guinness Split of Stout"]
        .map((drinkLabel) => ({ ...pintGlass, drinkLabel })),
      { ...unmeasured, drinkLabel: "Guinness 2 Pints (Glass)" },
      { drinkLabel: "Guinness Glass", originalServing: null, servingSize: "Pint" },
    ]) {
      const rejectedRow = { ...sourcePint, ...fields };
      writeFileSync(source, JSON.stringify(rejectedRow));
      const rejected = run();
      expect(rejected.status, JSON.stringify(fields)).toBe(1);
      expect(rejected.stderr).toContain("2026-12-26.jsonl");
      expect(readFileSync(output, "utf8")).toBe(before);
      expect(JSON.parse(readFileSync(source, "utf8"))).toEqual(rejectedRow);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("shows all fifteen Simpson’s drinks and labels the four older prices at Fitzgerald’s", async () => {
  const id = "venue-ie-n13840435843";
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(menu).toHaveLength(15);
  const choices = menuBasketItems(id, [], menu);
  expect(choices).toHaveLength(15);
  for (const [name, kind, unitPence] of [["Baileys Coffee", "other", 725], ["Hot Chocolate", "soft-drink", 340]]) {
    const drink = menu.find((item) => item.name === name);
    expect(drink?.category).toBe(kind);
    expect(drink?.servingSize).toBeUndefined();
    expect(choices).toContainEqual(expect.objectContaining({ name, unitPence }));
  }
  const bar = "venue-ie-n4710373867";
  const previous = (await iePriceBundleRowsFor(bar)).rows.filter((row) => row.sourceUrl?.endsWith("Menu-2025.pdf"));
  const note = venueMenuNote(bar);
  expect(previous).toHaveLength(4);
  expect(note).toContain("2025");
  for (const row of previous) expect(note).toContain(row.drinkLabel);
});

it("keeps older Fitzgerald’s scores separate and does not guess the Old Fashioned recipe", async () => {
  const id = "venue-ie-n4710373867";
  const { rows } = await iePriceBundleRowsFor(id);
  const history = readFileSync("data/ie_prices/superseded/2026-12-29-fitzgeralds.jsonl", "utf8").trim()
    .split("\n").map((line) => JSON.parse(line));
  const prior = irishPricesByVenue(history).get(id) ?? [];
  expect(prior).toHaveLength(6);
  expect(prior.every((row) => row.observedAt === "2026-12-25")).toBe(true);
  const original = basePubMenu(id, prior);
  const menu = basePubMenu(id, rows);
  for (const [oldId, label] of [
    ["drink-item-0089e7f544f0dfd5", "APEROL SPRITZ"], ["drink-item-27979fca1e3a56aa", "GREEN SPOT"],
    ["drink-item-f9b8f6a453f41604", "HENDRICKS"], ["drink-item-f3e40989a56e6369", "POWERS GOLD LABEL"],
  ]) {
    expect(original.some((item) => item.id === oldId)).toBe(true);
    const links = menu.filter((item) => item.previousRatings?.some((ref) => ref.id === oldId));
    expect(links.map((item) => item.name)).toEqual([label]);
    expect(menu.some((item) => item.id === oldId)).toBe(false);
  }
  expect(menu.filter((item) => item.previousRatings?.length)).toHaveLength(4);
  expect(menu.some((item) => item.previousRatings?.some((ref) => ref.id === "drink-item-717ffc9cd356ab7c"))).toBe(false);
});

it("keeps the October Fitzgerald’s menu prices without old glass sizes", async () => {
  const { rows } = await iePriceBundleRowsFor("venue-ie-n4710373867");
  const updated = rows.filter((row) => /^(aperol spritz|green spot)$/i.test(row.drinkLabel ?? ""));
  expect(updated).toHaveLength(2);
  expect(updated.map((row) => row.priceGbp).sort((a, b) => a - b)).toEqual([12.2, 15]);
  expect(updated.every((row) => !row.servingSize && row.sourceUrl?.endsWith("October-2026.pdf"))).toBe(true);
});

it("keeps both hot drinks lists complete, with the boozy chocolate separate", async () => {
  for (const [id, url, count, cents] of [
    ["venue-ie-w1532670313", "https://bunkers.ie/menus/breakfast/", 16, 420],
    ["venue-ie-n1431043154", "https://www.fitzsimonsbar.ie/menus/dessert-menu/", 12, 430],
  ] as const) {
    const { rows } = await iePriceBundleRowsFor(id);
    const menu = basePubMenu(id, rows.filter((row) => row.sourceUrl === url && row.observedAt === "2026-12-29"));
    const drinks = menuBasketItems(id, [], menu);
    expect(drinks).toHaveLength(count);
    expect(drinks).toContainEqual(expect.objectContaining({ name: "Hot Chocolate", unitPence: cents }));
    if (count === 12) {
      expect(drinks).toContainEqual(expect.objectContaining({ name: "Over 18's Hot Chocolate", unitPence: 1180 }));
    }
  }
});

it("keeps the Capel Street menu off the other Slattery’s and a dessert out of pint prices", async () => {
  const capel = await iePriceBundleRowsFor("venue-ie-w229061164");
  const canal = await iePriceBundleRowsFor("venue-ie-w96255051");
  expect(canal.status).not.toBe("unavailable");
  expect(canal.rows.filter((row) => row.sourceUrl?.includes("slatterys.bar/"))).toEqual([]);
  const menu = capel.rows.filter((row) => row.sourceUrl === "https://slatterys.bar/menu-page/");
  expect(menu).toEqual(expect.arrayContaining([
    expect.objectContaining({ drinkLabel: "Prosecco", servingSize: "Glass", priceGbp: 9.6 }),
    expect.objectContaining({ drinkLabel: "Mimosa", servingSize: "Glass", priceGbp: 8.5 }),
  ]));
  expect(capel.rows.some((row) => row.category === "beer" && row.sourceUrl?.includes("food-menu-2026.pdf"))).toBe(false);
  expect(capel.rows.some((row) => row.lane === "listing-site" && row.drinkLabel === "Guinness")).toBe(true);
});

it("keeps the old Dublin pint scores separate after the menu replaces their printed names", async () => {
  const venueId = "venue-ie-r14462907";
  const { rows } = await iePriceBundleRowsFor(venueId);
  const menu = basePubMenu(venueId, rows);
  for (const [name, oldName, id] of [
    ["Rockshore Lager", "Rockshore", "drink-item-e2e1265cb6b7713c"],
    ["Neck Oil", "Beavertown Neck Oil", "drink-item-40a0d2f62277c6d6"],
    ["Moretti", "Birra Moretti", "drink-item-06ff4652ff7533b2"],
    ["Bulmers Cider", "Bulmers", "drink-item-fe77565073da8a30"],
    ["Orchard Thieves Cider", "Orchard Thieves", "drink-item-5aa84f4f2099d72f"],
  ] as const) {
    expect(menu.filter((item) => item.previousRatings?.some((r) => r.id === id && r.name === oldName))
      .map((item) => [item.name, item.servingSize])).toEqual([[name, "Pint"]]);
    expect(menu.some((item) => item.id === id)).toBe(false);
  }
});

it("retains the old Dublin scores without guessing a serving or combining products", async () => {
  const venueId = "venue-ie-n5073432440";
  const { rows } = await iePriceBundleRowsFor(venueId);
  const menu = basePubMenu(venueId, rows);
  for (const [name, id] of [
    ["Margarita", "drink-item-0d80684cfaa55cac"],
    ["Mojito", "drink-item-0385cd288cd2d988"],
    ["Negroni", "drink-item-c347683e6cdf5d1e"],
    ["Pornstar Martini", "drink-item-d34d1eb12ae2a291"],
    ["Coca Cola", "drink-item-25d51c0cf1d1c2ec"],
  ]) {
    const linked = menu.filter((item) => item.previousRatings?.some((ref) => ref.id === id));
    expect(linked.map((item) => [item.name, item.servingSize])).toEqual([[name, undefined]]);
    expect(menu.some((item) => item.id === id)).toBe(false);
  }
  expect(menu.filter((item) => item.previousRatings?.length)).toHaveLength(5);
});

it("charges only the chosen Irish serving when two prices share an older rating", () => {
  const id = sourcePint.venueId;
  const actual = { ...sourcePint, priceEur: 7 };
  for (const originalServing of ["330ml bottle", "Half pint", "440ml can"]) {
    const other = { ...sourcePint, originalServing, priceEur: 7.9 };
    for (const pair of [[actual, other], [other, actual]]) {
      const rows = irishPricesByVenue(pair).get(id)!;
      const menu = basePubMenu(id, rows);
      expect(menu).toHaveLength(2);
      const basket = menuBasketItems(id, [], menu);
      expect(basket).toHaveLength(2);
      for (const choice of basket) {
        const subtotal = menuBasketSubtotalPence(basket, { [choice.id]: 1 });
        expect(subtotal).toBe(choice.serving === "Pint" ? 700 : 790);
      }
      expect(new Set(menu.map((drink) => drink.id)).size).toBe(1);
      expect(new Set(menu.map(drinkMenuKey)).size).toBe(2);
      const earlier = iePriceRow({ ...sourcePint, drinkLabel: "Guinness (Pint)", observedAt: "2026-06-10" })!;
      const oldId = basePubMenu(id, [earlier])[0]!.id;
      const withHistory = basePubMenu(id, [...rows, earlier]);
      expect(withHistory.filter((item) => item.previousRatings?.some((ref) => ref.id === oldId))
        .map((item) => item.servingSize)).toEqual(["Pint"]);
    }
  }
});

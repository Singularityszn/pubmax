// A pub's sheet of supplier costs. A cost is never stored from an inference: the answers decide every figure, and
// no heading does. Each reviewer's input is here with its answers: the stored figure is right for them, or the
// line the screen shows is one a publican sees is wrong.

import { describe, expect, it } from "vitest";

import { cleanCostSheetAnswers, packWord, readCostSheet, shownOf, VAT_RATE_NEEDED, type CostSheetAnswers, type CostSheetRead } from "@/lib/costSheet";
import { answersFrom, asksFigures, COST_SHEET_OPEN, costLineWords, costsMayHaveChanged, transitionCostSheet, withAnswer, withRole, type CostSheetDraft, type CostSheetEvent, type CostSheetFlow } from "@/lib/costSheetFlow";
import { resplitCostSheet, suggestCostSheet } from "@/lib/costSheetSuggest";
import { readSheetRows, sheetCsv } from "@/lib/sheetText";

import { OWN_STOCK_SHEET, REAL_COST_SHEETS, type CostSheetStep } from "./helpers/costSheetFixtures";

const TODAY = "2026-12-28";
const NONE = { inPack: null, supplier: null, quantity: null, date: null };
const BASE: CostSheetAnswers = {
  separator: ",", skip: 1, columns: { product: 0, pack: 1, cost: 2, ...NONE },
  pack: null, supplier: "Fennel & Hart", date: "2026-12-03", costFor: "pack", vat: "out", vatPercent: null, figures: null,
};
const FIGURES = "Say how your sheet writes one thousand two hundred and a half: 1,200.50 or 1.200,50.";
const read = (text: string, over: Partial<CostSheetAnswers> = {}): CostSheetRead => {
  const made = readCostSheet(text, { ...BASE, ...over }, TODAY);
  if ("needs" in made) throw new Error(made.needs);
  return made;
};
const say = (line: { quantity: number; product: string; pack: string; costPence: number }) => `${line.quantity} x ${line.product}, ${line.pack} = ${line.costPence}`;
const stored = (text: string, over: Partial<CostSheetAnswers> = {}) => read(text, over).lines.map(say);
const reasons = (text: string, over: Partial<CostSheetAnswers> = {}) => read(text, over).problems.map((problem) => `${problem.row}: ${problem.reason}`);
const invoice = { product: 0, supplier: 1, pack: 2, quantity: 3, cost: 5, date: 6, inPack: null };
const answersOf = (draft: CostSheetDraft, text: string) => answersFrom(draft, readSheetRows(text, draft.separator));
const apply = (draft: CostSheetDraft, step: CostSheetStep): CostSheetDraft => ("column" in step ? withRole(draft, step.column, step.role) : withAnswer(draft, step));

describe("the answers decide every figure, and no heading does", () => {
  const WORDINGS = [["Gross", "Net"], ["Inc", "Ex"], ["Gross", "Nett"], ["with VAT", "without VAT"], ["VAT inc", "VAT ex"], ["Incl.", "Excl."], ["inc VAT", "net"], ["Brutto", "Netto"]];

  it.each(WORDINGS)("a heading of two rows worded %s and %s stores what the chosen column and the VAT answer say", (gross, net) => {
    for (const between of ["\n", "\n,,,,,,\n"]) {
      const sheet = `Product,Supplier,Pack,Qty,Cost,,Date${between},,,,${gross},${net},\nGuinness,Fennel & Hart,11 gal keg,2,171.00,142.50,03/12/2026`;
      expect(stored(sheet, { skip: 2, columns: invoice })).toEqual(["2 x Guinness, 11 gal keg = 28500"]);
      expect(stored(sheet, { skip: 2, columns: { ...invoice, cost: 4 }, vat: "in", vatPercent: 20 })).toEqual(["2 x Guinness, 11 gal keg = 28500"]);
      // The screen starts with no cost column chosen: two columns could be it.
      expect(suggestCostSheet(sheet, 20).roles.includes("cost")).toBe(false);
    }
  });

  it.each(["Cost (VAT included)", "Cost VAT inc", "Cost incVAT", "Cost inc", "Cost (incl)", "Cost + VAT", "Kosten", ""])("a cost column headed %j is net only when the answer says no VAT is in it", (heading) => {
    const sheet = `Product,Pack,Qty,${heading}\nGuinness,11 gal keg,2,171.00`;
    const columns = { ...BASE.columns, quantity: 2, cost: 3 };
    expect(stored(sheet, { columns, vat: "in", vatPercent: 20 })).toEqual(["2 x Guinness, 11 gal keg = 28500"]);
    expect(stored(sheet, { columns })).toEqual(["2 x Guinness, 11 gal keg = 34200"]);
  });

  // M1: "inc delivery" is not "inc VAT", "can vary" is not a can, and "Keg price inc VAT" answered both questions.
  it("asks for the unit and VAT regardless of the cost heading or pack", () => {
    const headings = [
      "Price inc delivery", "Cost inc duty", "Value inc", "Cost (can vary)", "Keg price inc VAT",
      "Price inc VAT", "Case price", "Bottle price", "Net", "Price ex VAT",
    ];
    for (const heading of headings) {
      for (const pack of ["24 x 330ml", "11 gal keg", "70cl bottle"]) {
        const sheet = `Product,Pack,${heading}\nPeroni,${pack},25.20`;
        const draft = suggestCostSheet(sheet, 20);
        expect.soft(draft, sheet).toMatchObject({ roles: ["product", "pack", "cost"], costFor: null, vat: null, figures: null });
        expect.soft(answersOf({ ...draft, supplier: "Booker", date: "2026-12-03" }, sheet), sheet).toEqual({
          needs: ["Say what the cost is for.", "Say whether VAT is in these costs."],
        });
      }
    }
  });

  it("takes VAT off to the penny, at the rate the answer gives and at no other", () => {
    const net = (gross: string, vatPercent: number) => read(`Product,Pack,Cost\nGuinness,11 gal keg,"${gross}"`, { vat: "in", vatPercent, figures: "point" }).lines[0]?.costPence;
    expect([net("171.00", 20), net("25.20", 20), net("0.01", 20), net("100.00", 23), net("113.50", 13.5), net("1,420.50", 20), net("19.99", 20)]).toEqual([14250, 2100, 1, 8130, 10000, 118375, 1666]);
    // A rate sent with "no VAT in these costs" takes nothing off.
    const clean = cleanCostSheetAnswers({ ...BASE, vat: "out", vatPercent: 20 });
    expect(clean).toMatchObject({ vat: "out", vatPercent: null });
    expect(stored("Product,Pack,Cost\nGuinness,11 gal keg,171.00", clean as CostSheetAnswers)).toEqual(["1 x Guinness, 11 gal keg = 17100"]);
  });

  it("uses the pub's currency, refuses mixed symbols and keeps money out of quantities", () => {
    const text = "Product,Pack,Cost,Qty\nGin,70cl bottle,€10,2\nRum,70cl bottle,£10,2\nAle,330ml can,£10€,2\nCola,330ml can,10,£2";
    const answers = { ...BASE, columns: { ...BASE.columns, quantity: 3 } };
    for (const currency of ["GBP", "EUR"] as const) {
      const read = readCostSheet(text, answers, TODAY, currency);
      expect("lines" in read && read.lines.map(say)).toEqual([`2 x ${currency === "GBP" ? "Rum" : "Gin"}, 70cl bottle = 2000`]);
    }
  });

  it.each(["70cl x 40% ABV", "330ml x 3.5%", "330ml x 24.5", "330ml x 24cl"])("never multiplies a cost by an ambiguous size or strength in %s", (pack) => {
    expect(stored(`Product,Pack,Cost\nGin,${pack},12.99`, { costFor: "unit" })).toEqual([]);
  });

  it.each(["330ml x 1", "1 x 330ml"])("uses an explicit one and refuses a conflicting case size in %s", (pack) => {
    const sheet = `Product,Pack,Cost,Units\nAle,${pack},1.05,24`;
    expect(stored(sheet, { costFor: "unit", columns: { ...BASE.columns, inPack: 3 } })).toEqual([]);
    expect(stored(sheet, { costFor: "unit" })).toEqual([`1 x Ale, ${pack} = 105`]);
  });

  it("stops a wide sheet before showing a cost the server cannot read", () => {
    const text = "Product,Pack," + ",".repeat(58) + "Cost\nGin,70cl bottle," + ",".repeat(58) + "12.99";
    const draft = suggestCostSheet(text, 20);
    expect(draft.roles.length).toBeLessThanOrEqual(60);
    expect(answersOf({ ...draft, supplier: "Booker", date: "2026-12-03", costFor: "pack", vat: "out" }, text)).toHaveProperty("needs");
  });

  it("works a cost out for one pack or for one single bottle, as the answer says", () => {
    // Qty counts bottles and Unit price is one bottle.
    const bottles = "Product,Pack,Qty,Unit price,Total\nPeroni,24 x 330ml,24,1.05,25.20";
    const columns = { ...BASE.columns, cost: 3 };
    expect(stored(bottles, { columns, costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    expect(stored(bottles, { columns: { ...BASE.columns, cost: 4 } })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    // With Qty read as packs the line says 24 cases for 604.80, beside a sheet that says 25.20.
    expect(stored(bottles, { columns: { ...columns, quantity: 2 }, costFor: "unit" })).toEqual(["24 x Peroni, 24 x 330ml = 60480"]);
    // Two columns could be the cost: the screen starts with none.
    expect(suggestCostSheet(bottles, 20).roles.includes("cost")).toBe(false);

    // Only a unit price and a pack of 24. Each answer is the arithmetic it names.
    const list = "Product,Pack,Unit price\nPeroni,24 x 330ml,1.05";
    expect(stored(list, { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    expect(stored(list)).toEqual(["1 x Peroni, 24 x 330ml = 105"]);
    // A bottle price with parts of a penny loses nothing before it is multiplied.
    expect(stored("Product,Pack,Bottle\nPeroni,24 x 330ml,1.0417", { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2500"]);
    expect(stored("Product,Pack,Case price\nPeroni,24 x 330ml,25.20", { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 60480"]);

    // The pack column holds one bottle and the cost is a case. The line says one 330ml costs 25.20.
    const sized = "Product,Size,Qty,Units,Case price\nPeroni,330ml,2,48,25.20";
    expect(stored(sized, { columns: { ...BASE.columns, quantity: 2, cost: 4 } })).toEqual(["2 x Peroni, 330ml = 5040"]);
    expect([packWord("330ml"), packWord("24 x 330ml"), packWord("11 gal keg"), packWord("firkin"), packWord("70cl bottle")]).toEqual(["for one 330ml", "a case", "a keg", "a firkin", "a bottle"]);
  });

  // H1: a figure that is the total of the row is the cost of the line. It is never multiplied.
  it("stores a total for all the packs on the row as the cost of the line", () => {
    const own = "Date,Supplier,Product,Pack,Quantity,Total ex VAT\n2026-12-03,Fennel & Hart,Guinness,11 gal keg,2,285.00\n2026-12-03,Fennel & Hart,Madri,11 gal keg,0,151.20\n2026-12-03,Fennel & Hart,Peroni,24 x 330ml,,25.20";
    const columns = { date: 0, supplier: 1, product: 2, pack: 3, quantity: 4, cost: 5, inPack: null };
    expect(stored(own, { columns, costFor: "row" })).toEqual(["2 x Guinness, 11 gal keg = 28500"]);
    expect(reasons(own, { columns, costFor: "row" })).toEqual(['3: "0" is not a whole number of packs. Write it like 2.', "4: This row does not say how many packs."]);
    expect(stored(own, { columns, costFor: "row", vat: "in", vatPercent: 20 })).toEqual(["2 x Guinness, 11 gal keg = 23750"]);
    // The other two answers are the wrong arithmetic for this sheet, and each says so on the line.
    expect(stored(own, { columns })).toEqual(["2 x Guinness, 11 gal keg = 57000"]);
    expect(stored(own, { columns: { ...columns, quantity: null } })).toEqual(["1 x Guinness, 11 gal keg = 28500", "1 x Madri, 11 gal keg = 15120", "1 x Peroni, 24 x 330ml = 2520"]);
    // It needs the column that says how many packs.
    expect(cleanCostSheetAnswers({ ...BASE, costFor: "row" })).toBe("Choose the column that says how many packs, or say the cost is for one pack.");
    const draft = { ...suggestCostSheet(own, 20), costFor: "row" as const, vat: "out" as const };
    expect(answersOf(withRole(draft, 4, null), own)).toEqual({ needs: ["Say what the cost is for.", "Say whether VAT is in these costs."] });
    expect(answersOf({ ...withRole(draft, 4, null), costFor: "row", vat: "out" }, own)).toEqual({ needs: ["Choose the column that says how many packs, or say the cost is for one pack."] });
  });

  it("brings the app's own costs file back in to the same pence", () => {
    const held = [
      { invoiceDate: "2026-12-03", supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 2, costPence: 28500 },
      { invoiceDate: "2026-12-01", supplier: "Matthew Clark", product: "Peroni", pack: "24 x 330 ml", quantity: 3, costPence: 7561 },
      { invoiceDate: "2026-11-30", supplier: "Smith, John & Sons", product: '"Big" lager', pack: "70 cl bottle", quantity: 999, costPence: 5_000_000 },
    ];
    // The file as lib/businessExport.server.ts writes it.
    const file = sheetCsv([["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"], ...held.map((line) => [line.invoiceDate, line.supplier, line.product, line.pack, String(line.quantity), (line.costPence / 100).toFixed(2)])]);
    const start = suggestCostSheet(file, 20);
    expect(start.roles).toEqual(["date", "supplier", "product", "pack", "quantity", "cost"]);
    const answers = answersOf({ ...start, costFor: "row", vat: "out" }, file) as CostSheetAnswers;
    expect(read(file, answers).lines).toEqual(held.map((line, at) => ({ ...line, row: at + 2 })));
  });

  // M4: every figure on a sheet is read the one way, and the person says which.
  it("reads no figure with a comma before the person says what the comma is", () => {
    const sheet = 'Product,Pack,Qty,Cost\nPeroni,24 x 330ml,2,"25,20"\nGin,70cl bottle,1,"0,875"\nRum,70cl bottle,1,"1,250"\nAle,firkin,1,"1.200,50"\nMild,firkin,1,25.20';
    const columns = { ...BASE.columns, quantity: 2, cost: 3 };
    expect(readCostSheet(sheet, { ...BASE, columns }, TODAY)).toEqual({ needs: FIGURES });
    expect(stored(sheet, { columns, figures: "comma" })).toEqual(["2 x Peroni, 24 x 330ml = 5040", "1 x Gin, 70cl bottle = 88", "1 x Rum, 70cl bottle = 125", "1 x Ale, firkin = 120050"]);
    expect(reasons(sheet, { columns, figures: "comma" })).toEqual(['6: "25.20" is not a cost. Write it like 25.20.']);
    expect(stored(sheet, { columns, figures: "point" })).toEqual(["1 x Rum, 70cl bottle = 125000", "1 x Mild, firkin = 2520"]);
    expect(reasons(sheet, { columns, figures: "point" })).toEqual([
      '2: "25,20" is not a cost. Write it like 25.20.', '3: "0,875" is not a cost. Write it like 25.20.', '5: "1.200,50" is not a cost. Write it like 25.20.',
    ]);
    // A comma in the number of packs asks too. One in a name, a pack or a row above the first cost does not.
    expect(readCostSheet('Product,Pack,Qty,Cost\nPeroni,24 x 330ml,"2,0",25.20', { ...BASE, columns }, TODAY)).toEqual({ needs: FIGURES });
    expect(stored('"Costs, December",,,\n"Smith, John",24 x 330ml,2,25.20', { columns })).toEqual(["2 x Smith, John, 24 x 330ml = 5040"]);
    // The screen asks it with no answer chosen, and only when a figure holds a comma.
    const draft = { ...suggestCostSheet(sheet, 20), supplier: "Booker", date: "2026-12-03", costFor: "pack" as const, vat: "out" as const };
    expect([draft.figures, asksFigures(draft, readSheetRows(sheet, ","))]).toEqual([null, true]);
    expect(answersOf(draft, sheet)).toEqual({ needs: [FIGURES] });
    expect(answersOf({ ...draft, figures: "comma" }, sheet)).toMatchObject({ figures: "comma" });
    const plain = "Product,Pack,Cost\nPeroni,24 x 330ml,25.20";
    expect(answersOf({ ...draft, roles: ["product", "pack", "cost"], figures: "comma" }, plain)).toMatchObject({ figures: null });
    expect(stored("Product,Pack,Cost\nPeroni,24 x 330ml,.50\nGin,70cl bottle,£18\nRum,70cl bottle,18.\nAle,firkin,.")).toEqual(["1 x Peroni, 24 x 330ml = 50", "1 x Gin, 70cl bottle = 1800"]);
  });

  // M5: the size of one bottle in one column and the number in a case in another.
  it("stores the pack with the number in a pack from its own column", () => {
    const list = "Product,Size,Case Size,Price ex VAT\nPeroni,330ml,24,25.20\nGin,70cl,1,18.00\nTonic,24 x 200ml,24,14.80\nCola,24 x 330ml,12,9.00\nMixer,200ml,lots,5.00\nAle,firkin,,80.00\nLager,330ml,,1.05";
    const columns = { ...BASE.columns, inPack: 2, cost: 3 };
    expect(suggestCostSheet("Product,Size,Case Size,Price ex VAT\nPeroni,330ml,24,25.20", 20).roles).toEqual(["product", "pack", "inPack", "cost"]);
    expect(stored(list, { columns })).toEqual(["1 x Peroni, 24 x 330ml = 2520", "1 x Gin, 70cl = 1800", "1 x Tonic, 24 x 200ml = 1480", "1 x Ale, firkin = 8000", "1 x Lager, 330ml = 105"]);
    expect(reasons(list, { columns })).toEqual(["5: The pack says 24 and the number in a pack says 12.", '6: "lots" is not a number in a pack. Write it like 24.']);
    // For one single bottle or can the figure is times the number in the pack. A row that gives no number is left out.
    expect(stored(list, { columns, costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 60480", "1 x Gin, 70cl = 1800", "1 x Tonic, 24 x 200ml = 35520", "1 x Ale, firkin = 8000"]);
    expect(reasons(list, { columns, costFor: "unit" }).at(-1)).toBe("8: This row does not say how many are in a pack. Write the pack like 24 x 330ml, or choose the column that holds the number in a pack.");
    // With no such column the number is the count the pack writes, or one for a pack that names one thing. A bare size gives none.
    const bare = "Product,Pack,Each\nPeroni,24 x 330ml,1.05\nGuinness,11 gal keg,142.50\nGin,70cl bottle,18.00\nLager,330ml,1.05\nCola,330ml x 24,0.40";
    expect(stored(bare, { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2520", "1 x Guinness, 11 gal keg = 14250", "1 x Gin, 70cl bottle = 1800", "1 x Cola, 330ml x 24 = 960"]);
    expect(reasons(bare, { costFor: "unit" })).toHaveLength(1);
    // A column of its own writes the number as a number, as "case of 12" or as "24 cans".
    expect(stored("Product,Size,In a case,Cost\nPeroni,330ml,case of 12,12.60\nCola,330ml,24 cans,9.00", { columns })).toEqual(["1 x Peroni, 12 x 330ml = 1260", "1 x Cola, 24 x 330ml = 900"]);
    expect(suggestCostSheet("Product,Pack,Case size,Cost\nAle,330ml bottle,case of 24,30", 20).roles).toEqual(["product", "pack", "inPack", "cost"]);
    // A "Case size" that holds the pack itself starts as the pack.
    expect(suggestCostSheet("Product,Case size,Cost\nPeroni,24 x 330ml,25.20", 20).roles).toEqual(["product", "pack", "cost"]);
  });

  // L6: a sheet with no pack column takes one pack for every row.
  it("takes one pack for every row of a sheet with no pack column", () => {
    const kegs = "Product,Cost\nGuinness,142.50\nMadri,151.20";
    expect(stored(kegs, { columns: { ...BASE.columns, pack: null, cost: 1 }, pack: "11 gal keg" })).toEqual(["1 x Guinness, 11 gal keg = 14250", "1 x Madri, 11 gal keg = 15120"]);
    const draft = { ...suggestCostSheet(kegs, 20), supplier: "Fennel & Hart", date: "2026-12-03", costFor: "pack" as const, vat: "out" as const };
    expect(answersOf(draft, kegs)).toEqual({ needs: ["Choose the pack column, or type one pack for every row."] });
    expect(answersOf({ ...draft, pack: "keg" }, kegs)).toEqual({ needs: ["That is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml."] });
    expect(answersOf({ ...draft, pack: " 11 gal keg " }, kegs)).toMatchObject({ pack: "11 gal keg", columns: { pack: null } });
  });
});

describe("a line as the screen says it before anything is stored", () => {
  const said = (text: string, written: string, over: Partial<CostSheetAnswers> = {}) => {
    const answers = { ...BASE, ...over };
    return costLineWords(read(text, over).lines[0]!, written, answers, "GBP");
  };

  it("says what one pack costs without VAT, how many, who from and when", () => {
    expect(said("Product,Pack,Cost,Qty\nPeroni,24 x 330ml,25.20,2", "25.20", { columns: { ...BASE.columns, quantity: 3 } })).toEqual({
      name: "Peroni, 24 x 330ml", each: "£25.20 a case", rest: "Without VAT · 2 for £50.40 · Fennel & Hart · 3 Dec 2026", worked: "Your sheet says 25.20: times 2 packs.",
    });
    expect(said("Product,Pack,Cost\nGuinness,11 gal keg,142.50", "142.50")).toMatchObject({ each: "£142.50 a keg", rest: "Without VAT · Fennel & Hart · 3 Dec 2026" });
  });

  it("says what was done to the figure on the sheet, so a wrong answer shows", () => {
    expect(said("Product,Pack,Cost\nPeroni,24 x 330ml,1.26", "1.26", { costFor: "unit", vat: "in", vatPercent: 20 }))
      .toMatchObject({ each: "£25.20 a case", worked: "Your sheet says 1.26: times 24 in the pack, less 20% VAT." });
    // A case price answered as a bottle price reads £604.80 a case, beside a sheet that says 25.20.
    expect(said("Product,Pack,Cost\nPeroni,24 x 330ml,25.20", "25.20", { costFor: "unit" }))
      .toMatchObject({ each: "£604.80 a case", worked: "Your sheet says 25.20: times 24 in the pack." });
    // A gross column answered as "no VAT in it" reads £171.00 a keg without VAT, and nothing was taken off.
    expect(said("Product,Pack,Cost\nGuinness,11 gal keg,171.00", "171.00")).toMatchObject({ each: "£171.00 a keg", worked: null });
    // A case price beside a pack that is one bottle reads as one 330ml at £25.20.
    expect(said("Product,Pack,Cost\nPeroni,330ml,25.20", "25.20")).toMatchObject({ name: "Peroni, 330ml", each: "£25.20 for one 330ml" });
    // A total for the row says it is for all of them. Answered as one pack, the line reads £285.00 a keg and 2 for £570.00.
    const total = "Product,Pack,Cost,Qty\nGuinness,11 gal keg,285.00,2";
    const columns = { ...BASE.columns, quantity: 3 };
    expect(said(total, "285.00", { columns, costFor: "row" })).toMatchObject({ each: "£142.50 a keg", rest: "Without VAT · 2 for £285.00 · Fennel & Hart · 3 Dec 2026", worked: "Your sheet says 285.00: for all 2 packs." });
    expect(said(total, "285.00", { columns })).toMatchObject({ each: "£285.00 a keg", rest: "Without VAT · 2 for £570.00 · Fennel & Hart · 3 Dec 2026", worked: "Your sheet says 285.00: times 2 packs." });
    expect(said(total, "285.00", { columns, costFor: "unit", vat: "in", vatPercent: 20 })).toMatchObject({ worked: "Your sheet says 285.00: times 2 packs, less 20% VAT." });
  });
});

describe("a request that lacks an answer", () => {
  const whole = { ...BASE, columns: { ...BASE.columns } };
  it.each<[string, Record<string, unknown>, string]>([
    ["how the cells are split", { separator: undefined }, "Say how your sheet splits its cells: tab, comma or semicolon."],
    ["the first cost row", { skip: undefined }, "Say which row holds the first cost."],
    ["the product column", { columns: { ...whole.columns, product: undefined } }, "Say which column holds the product."],
    ["the cost column", { columns: { ...whole.columns, cost: "2" } }, "Say which column holds the cost."],
    ["the pack column, or that there is none", { columns: { ...whole.columns, pack: undefined } }, "Say which column holds the pack, or that your sheet has none."],
    ["the pack of every row", { columns: { ...whole.columns, pack: null } }, "Give the pack of these costs. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml."],
    ["a pack of every row that has no size", { columns: { ...whole.columns, pack: null }, pack: "keg" }, "Give the pack of these costs. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml."],
    ["the number in a pack column, or that there is none", { columns: { ...whole.columns, inPack: undefined } }, "Say which column holds the number in a pack, or that your sheet has none."],
    ["the supplier column, or that there is none", { columns: { ...whole.columns, supplier: undefined } }, "Say which column holds the supplier, or that your sheet has none."],
    ["the quantity column, or that there is none", { columns: { ...whole.columns, quantity: undefined } }, "Say which column holds the number of packs, or that your sheet has none."],
    ["the date column, or that there is none", { columns: { ...whole.columns, date: -1 } }, "Say which column holds the date, or that your sheet has none."],
    ["two parts in one column", { columns: { ...whole.columns, quantity: 2 } }, "A column holds one part of a line. Two parts name the same column."],
    ["the supplier of every row", { supplier: " " }, "Give the supplier of these costs."],
    ["the date of every row", { date: "3 Dec" }, "Give the date of these costs."],
    ["what the cost is for", { costFor: undefined }, "Say what the cost is for: one pack, one single bottle or can, or all the packs on the row."],
    ["how many packs, for a cost for all of them", { costFor: "row" }, "Choose the column that says how many packs, or say the cost is for one pack."],
    ["whether VAT is in", { vat: undefined }, "Say whether VAT is in these costs."],
    ["the rate", { vat: "in", vatPercent: null }, VAT_RATE_NEEDED],
    ["a rate of nothing", { vat: "in", vatPercent: 0 }, VAT_RATE_NEEDED],
    ["a rate over 30", { vat: "in", vatPercent: 31 }, VAT_RATE_NEEDED],
    ["a rate of two decimal places", { vat: "in", vatPercent: 12.34 }, VAT_RATE_NEEDED],
    ["what a comma is, in words we do not know", { figures: "dots" }, FIGURES],
  ])("is refused with a line that names it: %s", (_name, over, line) => {
    expect(cleanCostSheetAnswers({ ...whole, ...over })).toBe(line);
  });

  it("is whole with every answer, and keeps no answer the sheet's own column gives", () => {
    expect(cleanCostSheetAnswers(whole)).toEqual(BASE);
    expect(cleanCostSheetAnswers({ ...whole, columns: invoice, pack: "firkin", supplier: "Typed", date: "2026-12-01", vat: "in", vatPercent: 13.5, figures: "comma" }))
      .toEqual({ ...BASE, columns: invoice, supplier: null, date: null, vat: "in", vatPercent: 13.5, figures: "comma" });
    expect(cleanCostSheetAnswers(null)).toBe("Say how your sheet splits its cells: tab, comma or semicolon.");
  });
});

describe("a row that does not read", () => {
  const columns = { product: 0, pack: 1, quantity: 2, cost: 3, date: 4, supplier: null, inPack: null };
  const row = (cells: string) => reasons(`Product,Pack,Qty,Cost,Date\n${cells}`, { columns });
  const NOT_A_PACK = "is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.";

  it.each<[string, string]>([
    [",11 gal keg,2,142.50,03/12/2026", "This row has no product."],
    ["Guinness,,2,142.50,03/12/2026", "This row has no pack."],
    ["Syrup,bag in box,2,40.00,03/12/2026", `"bag in box" ${NOT_A_PACK}`],
    ["Crisps,32 x 32.5g,2,11.29,03/12/2026", `"32 x 32.5g" ${NOT_A_PACK}`],
    // A cost becomes a cost for each drink from the size of the pack. These give no size.
    ["Guinness,keg,2,142.50,03/12/2026", `"keg" ${NOT_A_PACK}`],
    ["Peroni,case of 12,2,12.60,03/12/2026", `"case of 12" ${NOT_A_PACK}`],
    ["Cola,24 cans,2,9.00,03/12/2026", `"24 cans" ${NOT_A_PACK}`],
    // A pack that writes a number its reader does not read: the count is then not known, and it is not taken as one.
    ["Peroni,330ml bottle x 24,2,25.20,03/12/2026", `"330ml bottle x 24" ${NOT_A_PACK}`],
    ["Peroni,330ml bottle (24),2,25.20,03/12/2026", `"330ml bottle (24)" ${NOT_A_PACK}`],
    ["Peroni,24 x 330ml x 2,2,25.20,03/12/2026", `"24 x 330ml x 2" ${NOT_A_PACK}`],
    ["Guinness,11 gal keg x 2,2,142.50,03/12/2026", `"11 gal keg x 2" ${NOT_A_PACK}`],
    ["Guinness,11 gal keg,2,,03/12/2026", "This row has no cost."],
    ["Guinness,11 gal keg,2,about 140,03/12/2026", '"about 140" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,-142.50,03/12/2026", '"-142.50" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,0.00,03/12/2026", "A cost is more than 0."],
    ["Guinness,11 gal keg,,142.50,03/12/2026", "This row does not say how many packs."],
    ["Guinness,11 gal keg,2.5,142.50,03/12/2026", '"2.5" is not a whole number of packs. Write it like 2.'],
    ["Guinness,11 gal keg,0,142.50,03/12/2026", '"0" is not a whole number of packs. Write it like 2.'],
    ["Guinness,11 gal keg,2,142.50,", "This row has no date."],
    ["Guinness,11 gal keg,2,142.50,12/25/2026", '"12/25/2026" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,31/11/2026", '"31/11/2026" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,2026-13-01", '"2026-13-01" is not a day we can read. Write it like 25/12/2026.'],
    // A month is its whole name or its first three letters.
    ["Guinness,11 gal keg,2,142.50,1 Decaf 2026", '"1 Decaf 2026" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,31/12/2026", "This day is after today."],
    // No invoice a pub costs from is this old: a spreadsheet's empty date.
    ["Guinness,11 gal keg,2,142.50,01/01/1900", "This day is more than 10 years ago."],
    ["Guinness,11 gal keg,2,142.50,03-12-15", "This day is more than 10 years ago."],
    // A year in two digits that reads as an invoice day with the year first too: 20 Dec 2025 or 25 Dec 2020.
    ["Guinness,11 gal keg,2,142.50,20-12-25", '"20-12-25" could be two days. Write the year in four digits, like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,26-11-20", '"26-11-20" could be two days. Write the year in four digits, like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,26-12-03", '"26-12-03" could be two days. Write the year in four digits, like 25/12/2026.'],
    // Only a gap of thousands reads in a figure: 25 20 is not twenty-five pounds twenty, and not 2520.
    ["Guinness,11 gal keg,2,25 20,03/12/2026", '"25 20" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,1 20.50,03/12/2026", '"1 20.50" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,25. 20,03/12/2026", '"25. 20" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,142.50 each,03/12/2026", '"142.50 each" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,1 0,142.50,03/12/2026", '"1 0" is not a whole number of packs. Write it like 2.'],
    ["Guinness,11 gal keg,999,99999.00,03/12/2026", "This cost is too large to keep."],
    [`Guinness ${"x".repeat(200)},11 gal keg,2,142.50,03/12/2026`, "A cell on this row is too long to read."],
  ])("%s is left out with its reason", (cells, reason) => {
    expect(row(cells)).toEqual([`2: ${reason}`]);
    expect(stored(`Product,Pack,Qty,Cost,Date\n${cells}`, { columns })).toEqual([]);
  });

  it("reads a pack that writes its size twice, its strength or a count of one", () => {
    const packs = ["firkin 9 gal", "70cl bottle 40%", "1 x 70cl bottle", "330ml x 24", "24 x 330ml"];
    const sheet = read(`Product,Pack,Qty,Cost,Date\n${packs.map((pack, at) => `Ale ${at},${pack},1,80.00,03/12/2026`).join("\n")}`, { columns });
    expect(sheet.lines.map((line) => line.pack)).toEqual(packs);
  });

  it("reads a day as the UK writes it, or year first", () => {
    const days = ["03/12/2026", "3.12.26", "2026-12-03", "3 Dec 2026", "03-Dec-26", "3 December 2026", "2026-12-03 00:00:00", "03-12-2026", "Dec 3 2026", "December 3, 2026", "03-12-26", "2026/12/03"];
    const sheet = `Product,Pack,Qty,Cost,Date\n${days.map((day, at) => `Ale ${at},firkin,1,80.00,"${day}"`).join("\n")}`;
    expect(read(sheet, { columns }).lines.map((line) => line.invoiceDate)).toEqual(days.map(() => "2026-12-03"));
    expect(read("Product,Pack,Qty,Cost,Date\nAle,firkin,1,80.00,1 Sept 2026\nMild,firkin,1,80.00,28/12/2016", { columns }).lines.map((line) => line.invoiceDate)).toEqual(["2026-09-01", "2016-12-28"]);
    // A year in two digits is read day first when the year cannot lead: 2001, 2015 and 2029 are no invoice years today, and there is no 31st month.
    // Only dashes can hold a year first. A slash or a dot is the UK's day first, also when its first two digits could be a year.
    const short = ["01-12-26", "15.12.26", "29/11/26", "26-11-20 ", "3-12-26", "20/31/25", "20/12/25", "20.12.25", "26/11/20"];
    const dated = read(`Product,Pack,Qty,Cost,Date\n${short.map((day, at) => `Ale ${at},firkin,1,80.00,${day}`).join("\n")}`, { columns });
    expect(dated.lines.map((line) => line.invoiceDate)).toEqual(["2026-12-01", "2026-12-15", "2026-11-29", "2026-12-03", "2025-12-20", "2025-12-20", "2020-11-26"]);
    expect(dated.problems.map((problem) => problem.reason)).toEqual(['"26-11-20" could be two days. Write the year in four digits, like 25/12/2026.', '"20/31/25" is not a day we can read. Write it like 25/12/2026.']);
  });

  it("reads a gap in a figure only as a gap of thousands", () => {
    const figures = ["1 200.50", "\u00a3 25.20", "25.20 \u00a3", " 25.20 ", "12 345", "1\u00a0200.50"];
    expect(stored(`Product,Pack,Cost\n${figures.map((figure, at) => `Ale ${at},firkin,${figure}`).join("\n")}`).map((line) => line.split(" = ")[1])).toEqual(["120050", "2520", "2520", "2520", "1234500", "120050"]);
    // With a comma for the decimal point the gap is still thousands.
    expect(stored("Product;Pack;Cost\nAle;firkin;1 200,50", { separator: ";", figures: "comma" })).toEqual(["1 x Ale, firkin = 120050"]);
  });

  it("reads a pack that has one meaning, in the words the costs list holds", () => {
    const packs = "Product,Pack,Cost\nPepsi,1000ml,1.20\nWine,1500ml bottle,9.00\nRum,1750ml,30.00\nPeroni,Case 24 x 330ml,25.20\nCola,case of 12 x 330ml,6.00\nTonic,24 × 200 ml,14.80";
    expect(stored(packs)).toEqual(["1 x Pepsi, 1 ltr = 120", "1 x Wine, 1.5 ltr bottle = 900", "1 x Rum, 1.75 ltr = 3000", "1 x Peroni, 24 x 330ml = 2520", "1 x Cola, 12 x 330ml = 600", "1 x Tonic, 24 × 200 ml = 1480"]);
    expect(reasons("Product,Pack,Cost\nOdd,1125ml,3.00")).toEqual(['2: "1125ml" is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.']);
  });

  it("keeps a row that is on the sheet twice as one line, and refuses a row a stray quote runs over", () => {
    const twice = "Product,Pack,Cost\nGuinness,11 gal keg,142.50\nMadri,11 gal keg,151.20\nguinness , 11  gal keg,142.5";
    expect(stored(twice)).toEqual(["1 x Guinness, 11 gal keg = 14250", "1 x Madri, 11 gal keg = 15120"]);
    expect(reasons(twice)).toEqual(["4: This is on your sheet twice."]);
    const quote = 'Product,Pack,Cost\n"Old Hen,firkin,80.00\nMadri,11 gal keg,151.20\nPizza base,6",3.00\nGuinness,11 gal keg,142.50';
    expect(stored(quote)).toEqual(["1 x Guinness, 11 gal keg = 14250"]);
    expect(reasons(quote)).toEqual(["2: Rows 2 to 4 of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes."]);
  });

  // L2: the same product on the same day from two suppliers is two costs.
  it("keeps the same product from two suppliers as two lines", () => {
    const two = "Product,Pack,Cost,Supplier\nPeroni,24 x 330ml,25.20,Booker\nPeroni,24 x 330ml,25.20,Matthew Clark\nPeroni,24 x 330ml,25.20, booker";
    const made = read(two, { columns: { ...BASE.columns, supplier: 3 } });
    expect(made.lines.map((line) => line.supplier)).toEqual(["Booker", "Matthew Clark"]);
    expect(made.problems.map((problem) => `${problem.row}: ${problem.reason}`)).toEqual(["4: This is on your sheet twice."]);
  });

  it("stores the six parts of a line and nothing else on the sheet", () => {
    const sheet = "Product,Pack,Cost,Regular who asks for it,Card\nGuinness,11 gal keg,142.50,Dave Smith,4929 1234 5678 9012";
    const [line] = read(sheet).lines;
    expect(line).toEqual({ supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 14250, invoiceDate: "2026-12-03", row: 2 });
    expect(shownOf(read(sheet).lines)).toEqual({ lines: 1, pence: 14250 });
  });
});

describe("the screen's starting values and the answers a person gives", () => {
  it.each(REAL_COST_SHEETS)("sheet $sheet: $name", ({ text, steps, stored: expected, leftOut }) => {
    const start = suggestCostSheet(text, 20);
    // What the cost is for and whether VAT is in it are the person's on every sheet.
    expect(start).toMatchObject({ costFor: null, vat: null, figures: null });
    expect(answersOf(start, text)).toHaveProperty("needs");
    const answers = answersOf(steps.reduce(apply, start), text);
    expect(answers).not.toHaveProperty("needs");
    const made = read(text, answers as CostSheetAnswers);
    expect(made.lines.map(say)).toEqual(expected);
    expect(made.problems).toHaveLength(leftOut);
    // The answers pass the server's own check as they are.
    expect(cleanCostSheetAnswers(JSON.parse(JSON.stringify(answers)))).toEqual(answers);
  });

  it("never stores a name from a column that is no part of a line", () => {
    for (const { text, steps } of REAL_COST_SHEETS) {
      const made = read(text, answersOf(steps.reduce(apply, suggestCostSheet(text, 20)), text) as CostSheetAnswers);
      expect(JSON.stringify(made.lines)).not.toMatch(/Dave|Sue|favourite/);
    }
  });

  // M2: an answer is about the column it was given for.
  it("takes both answers back when the cost, the pack or the number of packs moves to another column", () => {
    const sheet = "Product,Pack,Net,Inc,Cases,In a case\nPeroni,24 x 330ml,25.20,30.24,2,24";
    const answered = { ...withRole(suggestCostSheet(sheet, 20), 2, "cost"), supplier: "Booker", date: "2026-12-03", costFor: "pack" as const, vat: "out" as const };
    expect(read(sheet, answersOf(answered, sheet) as CostSheetAnswers).lines.map(say)).toEqual(["2 x Peroni, 24 x 330ml = 5040"]);
    // Cost moves from Net to Inc: 30.24 is not stored as a cost without VAT.
    const moved = withRole(answered, 3, "cost");
    expect(moved).toMatchObject({ costFor: null, vat: null, supplier: "Booker", date: "2026-12-03" });
    expect(answersOf(moved, sheet)).toEqual({ needs: ["Say what the cost is for.", "Say whether VAT is in these costs."] });
    for (const [column, role] of [[1, null], [4, null], [5, "pack"], [5, "quantity"], [2, null]] as const) {
      expect(withRole(answered, column, role), `${column} ${role}`).toMatchObject({ costFor: null, vat: null });
    }
    // A part the two questions are not about keeps them, and so does the same choice made again.
    for (const [column, role] of [[0, null], [6, "supplier"], [6, "date"], [2, "cost"]] as const) {
      expect(withRole({ ...answered, roles: [...answered.roles, null] }, column, role), `${column} ${role}`).toMatchObject({ costFor: "pack", vat: "out" });
    }
  });

  // Every control of the screen against every answer. An answer goes when what it is about changes, and stays otherwise.
  const ASKED = "Product,Pack,Net,Inc,Cases,In a case,From,On\nPeroni,24 x 330ml,\"25,20\",\"30,24\",2,24,Booker,03/12/2026\nCorona,24 x 330ml,\"26,00\",\"31,20\",1,24,Booker,03/12/2026";
  const NO_PACK = "Product,Net,Inc\nGuinness,\"142,50\",\"171,00\"";
  const given = (sheet: string): CostSheetDraft => ({
    separator: ",", skip: 1, roles: sheet === ASKED ? ["product", "pack", "cost", null, "quantity", "inPack", null, null] : ["product", "cost", null],
    pack: "11 gal keg", supplier: "Booker", date: "2026-12-03", costFor: "unit", vat: "in", vatPercent: "20", figures: "comma",
  });
  const KEPT = { costFor: "unit", vat: "in", figures: "comma" };
  const BOUGHT = { costFor: null, vat: null, figures: "comma" };
  const ALL = { costFor: null, vat: null, figures: null };
  it.each<[string, (draft: CostSheetDraft) => CostSheetDraft, string, Record<string, unknown>]>([
    ["the cost column moves", (draft) => withRole(draft, 3, "cost"), ASKED, ALL],
    ["the cost column is not used", (draft) => withRole(draft, 2, null), ASKED, ALL],
    ["the How many column moves", (draft) => withRole(draft, 5, "quantity"), ASKED, ALL],
    ["the How many column is not used", (draft) => withRole(draft, 4, null), ASKED, ALL],
    ["the pack column moves", (draft) => withRole(draft, 6, "pack"), ASKED, BOUGHT],
    ["the pack column is not used", (draft) => withRole(draft, 1, null), ASKED, BOUGHT],
    ["the number in a pack moves", (draft) => withRole(draft, 6, "inPack"), ASKED, BOUGHT],
    ["the number in a pack column is not used", (draft) => withRole(draft, 5, null), ASKED, BOUGHT],
    ["one pack for every row is typed again", (draft) => withAnswer(draft, { pack: "24 x 330ml" }), NO_PACK, BOUGHT],
    ["one pack for every row is cleared", (draft) => withAnswer(draft, { pack: "" }), NO_PACK, BOUGHT],
    ["the cells are split another way", (draft) => resplitCostSheet(ASKED, 20, ";", draft), ASKED, ALL],
    ["the product column moves", (draft) => withRole(draft, 7, "product"), ASKED, KEPT],
    ["the supplier gets a column", (draft) => withRole(draft, 6, "supplier"), ASKED, KEPT],
    ["the date gets a column", (draft) => withRole(draft, 7, "date"), ASKED, KEPT],
    ["a column that held nothing is not used", (draft) => withRole(draft, 7, null), ASKED, KEPT],
    ["the same column is chosen again", (draft) => withRole(draft, 2, "cost"), ASKED, KEPT],
    ["the first cost moves to another row", (draft) => withAnswer(draft, { skip: 2 }), ASKED, KEPT],
    ["the same pack is typed with a space after it", (draft) => withAnswer(draft, { pack: "11 gal keg " }), NO_PACK, KEPT],
    ["the supplier is typed", (draft) => withAnswer(draft, { supplier: "Matthew Clark" }), ASKED, KEPT],
    ["the date is given", (draft) => withAnswer(draft, { date: "2026-12-04" }), ASKED, KEPT],
    ["the VAT rate is typed", (draft) => withAnswer(draft, { vatPercent: "5" }), ASKED, KEPT],
    ["the cost is said to be for something else", (draft) => withAnswer(draft, { costFor: "pack" }), ASKED, { ...KEPT, costFor: "pack" }],
    ["VAT is said to be out", (draft) => withAnswer(draft, { vat: "out" }), ASKED, { ...KEPT, vat: "out" }],
    ["the comma is said to be thousands", (draft) => withAnswer(draft, { figures: "point" }), ASKED, { ...KEPT, figures: "point" }],
  ])("when %s", (_control, change, sheet, answers) => {
    const before = given(sheet);
    const after = change(before);
    expect({ costFor: after.costFor, vat: after.vat, figures: after.figures }).toEqual(answers);
    // What was typed stays in every case but its own.
    expect(after.supplier === before.supplier || after.supplier === "Matthew Clark").toBe(true);
    expect(after.pack.trim() === before.pack || sheet === NO_PACK).toBe(true);
  });

  it("holds one VAT rate limit for the screen and the server, and shows no line for a rate over it", () => {
    const sheet = "Product,Pack,Cost\nPeroni,24 x 330ml,30.24";
    const draft = { ...suggestCostSheet(sheet, 20), supplier: "Booker", date: "2026-12-03", costFor: "pack" as const, vat: "in" as const };
    for (const typed of ["0", "0.1", "5", "20", "30", "30.1", "31", "99.9", "20.55", "abc", ""]) {
      const screen = answersOf({ ...draft, vatPercent: typed }, sheet);
      const server = cleanCostSheetAnswers({ ...BASE, vat: "in", vatPercent: Number(typed) });
      expect(["needs" in screen ? screen.needs : "rate", typed]).toEqual([typeof server === "string" ? [VAT_RATE_NEEDED] : "rate", typed]);
    }
    expect(answersOf({ ...draft, vatPercent: "30" }, sheet)).toMatchObject({ vatPercent: 30 });
    expect(VAT_RATE_NEEDED).toBe("Give the VAT rate: a number up to 30, such as 20.");
  });

  it("says what is still needed, in the order of the screen, and stores nothing from a stock sheet", () => {
    expect(answersOf(suggestCostSheet(OWN_STOCK_SHEET, 20), OWN_STOCK_SHEET)).toEqual({ needs: [
      "Choose the column that holds the cost.", "Choose the date column, or give the date of these costs.", "Say what the cost is for.", "Say whether VAT is in these costs.",
    ] });
    const blank: CostSheetDraft = { separator: ",", skip: 0, roles: [null, null, null], pack: "", supplier: "", date: "", costFor: null, vat: "in", vatPercent: "", figures: null };
    expect(answersFrom(blank, [])).toEqual({ needs: [
      "Choose the column that holds the product.", "Choose the pack column, or type one pack for every row.", "Choose the column that holds the cost.",
      "Choose the supplier column, or type the supplier.", "Choose the date column, or give the date of these costs.", "Say what the cost is for.", VAT_RATE_NEEDED,
    ] });
    // A part sits in one column: giving it to another column takes it from the first.
    expect(withRole({ ...blank, roles: ["product", "pack", null] }, 2, "product").roles).toEqual([null, "pack", "product"]);
    expect(withRole({ ...blank, roles: ["product", "pack", null] }, 0, null).roles).toEqual([null, "pack", null]);
  });
});

describe("the steps of bringing a sheet of costs in", () => {
  const draft = REAL_COST_SHEETS[2]!.steps.reduce(apply, suggestCostSheet(REAL_COST_SHEETS[2]!.text, 20));
  const unanswered = suggestCostSheet(REAL_COST_SHEETS[2]!.text, 20);
  const changed = { ...draft, vat: "in" as const };
  const done = { added: 3, alreadyThere: 0, refused: 0, unfinished: false };
  const checked: CostSheetFlow = { phase: "checked", text: "sheet", draft, key: null, error: null, saveTried: false };
  const saving: CostSheetFlow = { phase: "saving", text: "sheet", draft, key: "key-one-0001" };
  const failed: CostSheetFlow = { ...checked, key: "key-one-0001", error: "no", saveTried: true };
  const saved: CostSheetFlow = { phase: "saved", saved: done };

  it.each<[string, CostSheetFlow, CostSheetEvent, CostSheetFlow]>([
    ["a file that is not a sheet is refused at the paste box", COST_SHEET_OPEN, { type: "refused", message: "no" }, { phase: "open", error: "no" }],
    ["a sheet opens with its starting values and no attempt", COST_SHEET_OPEN, { type: "opened", text: "sheet", draft }, checked],
    ["an answer changes the draft", checked, { type: "answered", draft: changed }, { ...checked, draft: changed }],
    ["a save goes out with a new key", checked, { type: "save", key: "key-one-0001" }, saving],
    ["its answer ends the flow", saving, { type: "saved", key: "key-one-0001", saved: done }, saved],
    ["a save that fails keeps its key, so the retry is the same attempt", saving, { type: "failed", key: "key-one-0001", message: "no" }, failed],
    ["the retry goes out with the key it had, not the new one", failed, { type: "save", key: "key-two-0002" }, saving],
    ["a changed answer after a failed save is a new attempt", failed, { type: "answered", draft: changed }, { ...failed, draft: changed, key: null, error: null }],
  ])("%s", (_name, state, event, next) => {
    expect(transitionCostSheet(state, event)).toEqual(next);
  });

  it.each<[string, CostSheetFlow, CostSheetEvent]>([
    ["nothing is saved while an answer is missing", { ...checked, draft: unanswered }, { type: "save", key: "key-one-0001" }],
    ["nothing is saved before the person says what a comma is", { ...checked, text: 'Costs\na,b,c,d,e\n1,Peroni,330ml,24,"25,20"' }, { type: "save", key: "key-one-0001" }],
    ["no answer changes while a save is out", saving, { type: "answered", draft: changed }],
    ["a second save does not go out while one is out", saving, { type: "save", key: "key-two-0002" }],
    ["an answer for another attempt changes nothing", saving, { type: "saved", key: "key-two-0002", saved: done }],
    ["a failure for another attempt changes nothing", saving, { type: "failed", key: "key-two-0002", message: "no" }],
    ["nothing is asked after the save", saved, { type: "save", key: "key-two-0002" }],
    ["a refusal of a file does not close an open sheet", checked, { type: "refused", message: "no" }],
  ])("%s", (_name, state, event) => {
    expect(transitionCostSheet(state, event)).toBe(state);
  });

  it("knows the costs may have changed from the moment a save goes out", () => {
    expect([COST_SHEET_OPEN, checked, saving, failed, { ...failed, draft: changed, key: null }, saved].map(costsMayHaveChanged)).toEqual([false, false, true, true, true, true]);
  });
});

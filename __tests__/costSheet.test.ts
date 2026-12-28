// A pub's sheet of supplier costs. A cost is never stored from an inference: the answers decide every figure, and
// no heading does. Each reviewer's input is here with its answers: the stored figure is right for them, or the
// line the screen shows is one a publican sees is wrong.

import { describe, expect, it } from "vitest";

import { cleanCostSheetAnswers, packWord, readCostSheet, shownOf, type CostSheetAnswers } from "@/lib/costSheet";
import { answersFrom, COST_SHEET_OPEN, costLineWords, costsMayHaveChanged, transitionCostSheet, withRole, type CostSheetDraft, type CostSheetEvent, type CostSheetFlow } from "@/lib/costSheetFlow";
import { suggestCostSheet } from "@/lib/costSheetSuggest";

import { OWN_STOCK_SHEET, REAL_COST_SHEETS, type CostSheetStep } from "./helpers/costSheetFixtures";

const TODAY = "2026-12-28";
const BASE: CostSheetAnswers = {
  separator: ",", skip: 1, columns: { product: 0, pack: 1, cost: 2, supplier: null, quantity: null, date: null },
  supplier: "Fennel & Hart", date: "2026-12-03", costFor: "pack", vat: "out", vatPercent: null,
};
const read = (text: string, over: Partial<CostSheetAnswers> = {}) => readCostSheet(text, { ...BASE, ...over }, TODAY);
const stored = (text: string, over: Partial<CostSheetAnswers> = {}) => read(text, over).lines.map((line) => `${line.quantity} x ${line.product}, ${line.pack} = ${line.costPence}`);
const reasons = (text: string, over: Partial<CostSheetAnswers> = {}) => read(text, over).problems.map((problem) => `${problem.row}: ${problem.reason}`);
const invoice = { product: 0, supplier: 1, pack: 2, quantity: 3, cost: 5, date: 6 };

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
    // The screen never starts on "not in these costs" for these headings. It says VAT is in, or it asks.
    expect(suggestCostSheet(sheet, 20).vat).not.toBe("out");
  });

  it("takes VAT off to the penny, at the rate the answer gives and at no other", () => {
    const net = (gross: string, vatPercent: number) => read(`Product,Pack,Cost\nGuinness,11 gal keg,"${gross}"`, { vat: "in", vatPercent }).lines[0]?.costPence;
    expect([net("171.00", 20), net("25.20", 20), net("0.01", 20), net("100.00", 23), net("113.50", 13.5), net("1,420.50", 20), net("19.99", 20)]).toEqual([14250, 2100, 1, 8130, 10000, 118375, 1666]);
    // A rate sent with "no VAT in these costs" takes nothing off.
    const clean = cleanCostSheetAnswers({ ...BASE, vat: "out", vatPercent: 20 });
    expect(clean).toMatchObject({ vat: "out", vatPercent: null });
    expect(readCostSheet("Product,Pack,Cost\nGuinness,11 gal keg,171.00", clean as CostSheetAnswers, TODAY).lines[0]?.costPence).toBe(17100);
  });

  it("works a cost out for one pack or for one single bottle, as the answer says", () => {
    // Round five, 3: Qty counts bottles and Unit price is one bottle.
    const bottles = "Product,Pack,Qty,Unit price,Total\nPeroni,24 x 330ml,24,1.05,25.20";
    const columns = { ...BASE.columns, cost: 3 };
    expect(stored(bottles, { columns, costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    expect(stored(bottles, { columns: { ...BASE.columns, cost: 4 } })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    // With Qty read as packs the line says 24 cases for 604.80, beside a sheet that says 25.20.
    expect(stored(bottles, { columns: { ...columns, quantity: 2 }, costFor: "unit" })).toEqual(["24 x Peroni, 24 x 330ml = 60480"]);
    // Two columns could be the cost, and "Unit price" does not say what it buys: the screen starts with neither answer.
    expect(suggestCostSheet(bottles, 20)).toMatchObject({ costFor: null, vat: null });
    expect(suggestCostSheet(bottles, 20).roles.includes("cost")).toBe(false);

    // Round four, 1: only a unit price and a pack of 24. The screen asks, and each answer is the arithmetic it names.
    const list = "Product,Pack,Unit price\nPeroni,24 x 330ml,1.05";
    expect(suggestCostSheet(list, 20).costFor).toBeNull();
    expect(stored(list, { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2520"]);
    expect(stored(list)).toEqual(["1 x Peroni, 24 x 330ml = 105"]);
    // A bottle price with parts of a penny loses nothing before it is multiplied.
    expect(stored("Product,Pack,Bottle\nPeroni,24 x 330ml,1.0417", { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 2500"]);

    // Round five, 5: a heading that says "case" starts the screen on one pack. An answer of one bottle is still the person's.
    const cases = "Product,Pack,Case price\nPeroni,24 x 330ml,25.20";
    expect(suggestCostSheet(cases, 20).costFor).toBe("pack");
    expect(stored(cases, { costFor: "unit" })).toEqual(["1 x Peroni, 24 x 330ml = 60480"]);

    // Round five, 4: the pack column holds one bottle and the cost is a case. The line says a 330ml bottle costs 25.20.
    const sized = "Product,Size,Qty,Units,Case price\nPeroni,330ml,2,48,25.20";
    expect(stored(sized, { columns: { ...BASE.columns, quantity: 2, cost: 4 } })).toEqual(["2 x Peroni, 330ml = 5040"]);
    expect(packWord("330ml")).toBe("each");
    expect([packWord("24 x 330ml"), packWord("11 gal keg"), packWord("firkin"), packWord("70cl bottle")]).toEqual(["a case", "a keg", "a firkin", "a bottle"]);
  });
});

describe("a line as the screen says it before anything is stored", () => {
  const said = (text: string, written: string, over: Partial<CostSheetAnswers> = {}) => {
    const answers = { ...BASE, ...over };
    return costLineWords(readCostSheet(text, answers, TODAY).lines[0]!, written, answers, "GBP");
  };

  it("says what one pack costs without VAT, how many, who from and when", () => {
    expect(said("Product,Pack,Cost,Qty\nPeroni,24 x 330ml,25.20,2", "25.20", { columns: { ...BASE.columns, quantity: 3 } })).toEqual({
      name: "Peroni, 24 x 330ml", each: "£25.20 a case", rest: "Without VAT · 2 for £50.40 · Fennel & Hart · 3 Dec 2026", worked: null,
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
    // A case price beside a pack that is one bottle reads as a bottle at £25.20.
    expect(said("Product,Pack,Cost\nPeroni,330ml,25.20", "25.20")).toMatchObject({ name: "Peroni, 330ml", each: "£25.20 each" });
  });
});

describe("a request that lacks an answer", () => {
  const whole = { ...BASE, columns: { ...BASE.columns } };
  it.each<[string, Record<string, unknown>, string]>([
    ["how the cells are split", { separator: undefined }, "Say how your sheet splits its cells: tab, comma or semicolon."],
    ["the first cost row", { skip: undefined }, "Say which row holds the first cost."],
    ["the product column", { columns: { ...whole.columns, product: undefined } }, "Say which column holds the product."],
    ["the pack column", { columns: { ...whole.columns, pack: null } }, "Say which column holds the pack."],
    ["the cost column", { columns: { ...whole.columns, cost: "2" } }, "Say which column holds the cost."],
    ["the supplier column, or that there is none", { columns: { ...whole.columns, supplier: undefined } }, "Say which column holds the supplier, or that your sheet has none."],
    ["the quantity column, or that there is none", { columns: { ...whole.columns, quantity: undefined } }, "Say which column holds the number of packs, or that your sheet has none."],
    ["the date column, or that there is none", { columns: { ...whole.columns, date: -1 } }, "Say which column holds the date, or that your sheet has none."],
    ["two parts in one column", { columns: { ...whole.columns, quantity: 2 } }, "A column holds one part of a line. Two parts name the same column."],
    ["the supplier of every row", { supplier: " " }, "Give the supplier of these costs."],
    ["the date of every row", { date: "3 Dec" }, "Give the date of these costs."],
    ["what the cost is for", { costFor: undefined }, "Say what the cost is for: one pack, or one single bottle or can."],
    ["whether VAT is in", { vat: undefined }, "Say whether VAT is in these costs."],
    ["the rate", { vat: "in", vatPercent: null }, "Give the VAT rate that is in these costs."],
    ["a rate of nothing", { vat: "in", vatPercent: 0 }, "Give the VAT rate that is in these costs."],
    ["a rate over 30", { vat: "in", vatPercent: 31 }, "Give the VAT rate that is in these costs."],
    ["a rate of two decimal places", { vat: "in", vatPercent: 12.34 }, "Give the VAT rate that is in these costs."],
  ])("is refused with a line that names it: %s", (_name, over, line) => {
    expect(cleanCostSheetAnswers({ ...whole, ...over })).toBe(line);
  });

  it("is whole with every answer, and keeps no answer the sheet's own column gives", () => {
    expect(cleanCostSheetAnswers(whole)).toEqual(BASE);
    expect(cleanCostSheetAnswers({ ...whole, columns: invoice, supplier: "Typed", date: "2026-12-01", vat: "in", vatPercent: 13.5 }))
      .toEqual({ ...BASE, columns: invoice, supplier: null, date: null, vat: "in", vatPercent: 13.5 });
    expect(cleanCostSheetAnswers(null)).toBe("Say how your sheet splits its cells: tab, comma or semicolon.");
  });
});

describe("a row that does not read", () => {
  const columns = { product: 0, pack: 1, quantity: 2, cost: 3, date: 4, supplier: null };
  const row = (cells: string) => reasons(`Product,Pack,Qty,Cost,Date\n${cells}`, { columns });

  it.each<[string, string]>([
    [",11 gal keg,2,142.50,03/12/2026", "This row has no product."],
    ["Guinness,,2,142.50,03/12/2026", "This row has no pack."],
    ["Syrup,bag in box,2,40.00,03/12/2026", '"bag in box" is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.'],
    ["Crisps,32 x 32.5g,2,11.29,03/12/2026", '"32 x 32.5g" is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.'],
    ["Guinness,11 gal keg,2,,03/12/2026", "This row has no cost."],
    ["Guinness,11 gal keg,2,about 140,03/12/2026", '"about 140" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,-142.50,03/12/2026", '"-142.50" is not a cost. Write it like 25.20.'],
    ["Guinness,11 gal keg,2,0.00,03/12/2026", "A cost is more than 0."],
    ["Guinness,11 gal keg,,142.50,03/12/2026", "This row does not say how many packs."],
    ["Guinness,11 gal keg,2.5,142.50,03/12/2026", '"2.5" is not a whole number of packs. Write it like 2.'],
    ["Guinness,11 gal keg,0,142.50,03/12/2026", '"0" is not a whole number of packs. Write it like 2.'],
    ["Guinness,11 gal keg,2,142.50,", "This row has no date."],
    ["Guinness,11 gal keg,2,142.50,12/25/2026", '"12/25/2026" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,26-12-03", '"26-12-03" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,31/11/2026", '"31/11/2026" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,2026-13-01", '"2026-13-01" is not a day we can read. Write it like 25/12/2026.'],
    ["Guinness,11 gal keg,2,142.50,31/12/2026", "This day is after today."],
    ["Guinness,11 gal keg,999,99999.00,03/12/2026", "This cost is too large to keep."],
    [`Guinness ${"x".repeat(200)},11 gal keg,2,142.50,03/12/2026`, "A cell on this row is too long to read."],
  ])("%s is left out with its reason", (cells, reason) => {
    expect(row(cells)).toEqual([`2: ${reason}`]);
    expect(stored(`Product,Pack,Qty,Cost,Date\n${cells}`, { columns })).toEqual([]);
  });

  it("reads a day as the UK writes it, or year first", () => {
    const days = ["03/12/2026", "3.12.26", "2026-12-03", "3 Dec 2026", "03-Dec-26", "3 December 2026", "2026-12-03 00:00:00", "03-12-2026"];
    const sheet = `Product,Pack,Qty,Cost,Date\n${days.map((day, at) => `Ale ${at},firkin,1,80.00,${day}`).join("\n")}`;
    expect(read(sheet, { columns }).lines.map((line) => line.invoiceDate)).toEqual(days.map(() => "2026-12-03"));
  });

  it("keeps a row that is on the sheet twice as one line, and refuses a row a stray quote runs over", () => {
    const twice = "Product,Pack,Cost\nGuinness,11 gal keg,142.50\nMadri,11 gal keg,151.20\nguinness , 11  gal keg,142.5";
    expect(stored(twice)).toEqual(["1 x Guinness, 11 gal keg = 14250", "1 x Madri, 11 gal keg = 15120"]);
    expect(reasons(twice)).toEqual(["4: This is on your sheet twice."]);
    const quote = 'Product,Pack,Cost\n"Old Hen,firkin,80.00\nMadri,11 gal keg,151.20\nPizza base,6",3.00\nGuinness,11 gal keg,142.50';
    expect(stored(quote)).toEqual(["1 x Guinness, 11 gal keg = 14250"]);
    expect(reasons(quote)).toEqual(["2: Rows 2 to 4 of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes."]);
  });

  it("stores the six parts of a line and nothing else on the sheet", () => {
    const sheet = "Product,Pack,Cost,Regular who asks for it,Card\nGuinness,11 gal keg,142.50,Dave Smith,4929 1234 5678 9012";
    const [line] = read(sheet).lines;
    expect(line).toEqual({ supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 14250, invoiceDate: "2026-12-03", row: 2 });
    expect(shownOf(read(sheet).lines)).toEqual({ lines: 1, pence: 14250 });
  });
});

describe("the screen's starting values and the answers a person gives", () => {
  const apply = (draft: CostSheetDraft, step: CostSheetStep): CostSheetDraft => ("column" in step ? withRole(draft, step.column, step.role) : { ...draft, ...step });

  it.each(REAL_COST_SHEETS)("$name", ({ text, steps, stored: expected, leftOut }) => {
    const start = suggestCostSheet(text, 20);
    // Nothing can be stored from the starting values alone: at least one answer is the person's.
    expect(answersFrom(start)).toHaveProperty("needs");
    const answers = answersFrom(steps.reduce(apply, start));
    expect(answers).not.toHaveProperty("needs");
    const made = readCostSheet(text, answers as CostSheetAnswers, TODAY);
    expect(made.lines.map((line) => `${line.quantity} x ${line.product}, ${line.pack} = ${line.costPence}`)).toEqual(expected);
    expect(made.problems).toHaveLength(leftOut);
    // The answers pass the server's own check as they are.
    expect(cleanCostSheetAnswers(JSON.parse(JSON.stringify(answers)))).toEqual(answers);
  });

  it("never stores a name from a column that is no part of a line", () => {
    for (const { text, steps } of REAL_COST_SHEETS) {
      const made = readCostSheet(text, answersFrom(steps.reduce(apply, suggestCostSheet(text, 20))) as CostSheetAnswers, TODAY);
      expect(JSON.stringify(made.lines)).not.toMatch(/Dave|Sue|favourite/);
    }
  });

  it("says what is still needed, in the order of the screen, and stores nothing from a stock sheet", () => {
    expect(answersFrom(suggestCostSheet(OWN_STOCK_SHEET, 20))).toEqual({ needs: [
      "Choose the column that holds the cost.", "Choose the date column, or give the date of these costs.", "Say what the cost is for.", "Say whether VAT is in these costs.",
    ] });
    const blank: CostSheetDraft = { separator: ",", skip: 0, roles: [null, null, null], supplier: "", date: "", costFor: null, vat: "in", vatPercent: "" };
    expect(answersFrom(blank)).toEqual({ needs: [
      "Choose the column that holds the product.", "Choose the column that holds the pack.", "Choose the column that holds the cost.",
      "Choose the supplier column, or type the supplier.", "Choose the date column, or give the date of these costs.", "Say what the cost is for.", "Give the VAT rate.",
    ] });
    // A part sits in one column: giving it to another column takes it from the first.
    expect(withRole({ ...blank, roles: ["product", "pack", null] }, 2, "product").roles).toEqual([null, "pack", "product"]);
    expect(withRole({ ...blank, roles: ["product", "pack", null] }, 0, null).roles).toEqual([null, "pack", null]);
  });
});

describe("the steps of bringing a sheet of costs in", () => {
  const draft = REAL_COST_SHEETS[2]!.steps.reduce<CostSheetDraft>((held, step) => ("column" in step ? withRole(held, step.column, step.role) : { ...held, ...step }), suggestCostSheet(REAL_COST_SHEETS[2]!.text, 20));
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

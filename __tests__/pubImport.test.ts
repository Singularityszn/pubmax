// A pub's own sheet: cells pasted from a spreadsheet or a CSV file from a till
// or a supplier read into stock lines and cost lines. A row that does not read
// comes back with its reason and is never guessed.

import { describe, expect, it, vi } from "vitest";

import { againstList, readCostSheet, readSheetDay, readStockSheet } from "@/lib/pubImport";
import { decodeSheetBytes, isSheetText, readSheetText, sheetCsv } from "@/lib/sheetText";

const TODAY = "2026-12-27";
const tabbed = (rows: string[][]) => rows.map((row) => row.join("\t")).join("\r\n");

describe("the cells of a sheet", () => {
  it("reads cells copied from a spreadsheet, with Windows line ends and a cell that holds a line end", () => {
    const pasted = 'Item\tSupplier\tPack\r\nGuinness\tFennel & Hart\t11 gal keg\r\n\r\n"Tayto\ncheese & onion"\tHancocks\t"32 x 37.5 g ""box"""\r\n6" pizza base\tBrakes\tcase\r\n';
    expect(readSheetText(pasted)).toEqual([
      ["Item", "Supplier", "Pack"],
      ["Guinness", "Fennel & Hart", "11 gal keg"],
      [],
      ["Tayto\ncheese & onion", "Hancocks", '32 x 37.5 g "box"'],
      ['6" pizza base', "Brakes", "case"],
    ]);
  });

  it("reads a file's bytes as Excel wrote them: Windows-1252, UTF-16 with its mark, or UTF-8", () => {
    const sheet = "Item,Supplier,Cost\r\nJägermeister,Fennel & Hart,£18.50\r\nRosé,Añejo & Co,€12\r\n";
    const utf16le = new Uint8Array([0xff, 0xfe, ...Buffer.from(sheet, "utf16le")]);
    const utf16be = new Uint8Array([0xfe, 0xff, ...Buffer.from(sheet, "utf16le").swap16()]);
    // Excel on Windows: "CSV (Comma delimited)". The euro sign is byte 0x80, which Latin-1 does not hold.
    const windows1252 = new Uint8Array([...Buffer.from(sheet.replace("€", "\u0080"), "latin1")]);
    expect([...windows1252]).toContain(0xe4);
    const utf8 = new Uint8Array(Buffer.from(sheet, "utf8"));
    const utf8Marked = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    for (const bytes of [windows1252, utf16le, utf16be, utf8, utf8Marked]) {
      expect(readSheetText(decodeSheetBytes(bytes))).toEqual(readSheetText(sheet));
    }
    expect(readStockSheet(decodeSheetBytes(new Uint8Array([0xff, 0xfe, ...Buffer.from("Item\tSupplier\tPack\r\nGuinness\tFennel & Hart\t11 gal keg", "utf16le")]))).lines
      .map((line) => line.name)).toEqual(["Guinness"]);
    // UTF-16 with no mark: every other byte is zero, which no other sheet has.
    const unmarked = "Item\tSupplier\tPack\r\nJ\u00e4germeister\tMatthew Clark\t70 cl bottle";
    for (const encoding of ["utf16le", "utf16be"] as const) {
      const bytes = Buffer.from(unmarked, "utf16le");
      if (encoding === "utf16be") bytes.swap16();
      expect(readSheetText(decodeSheetBytes(new Uint8Array(bytes))), encoding).toEqual(readSheetText(unmarked));
    }
  });

  it("reads a CSV file with a byte-order mark, quoted commas and blank lines, in commas or semicolons", () => {
    expect(readSheetText('\uFEFFItem,Supplier,Cost\n"Smith, John & Sons bitter", Carlsberg ,"1,420.50"\n\n ,,\nLager,Molson,96\n\n')).toEqual([
      ["Item", "Supplier", "Cost"],
      ["Smith, John & Sons bitter", "Carlsberg", "1,420.50"],
      [],
      [],
      ["Lager", "Molson", "96"],
    ]);
    expect(readSheetText("Artikel;Lieferant;Preis\r\nPils;Bitburger;96,50\r\n")).toEqual([["Artikel", "Lieferant", "Preis"], ["Pils", "Bitburger", "96,50"]]);
  });

  it("writes a file that reads back to the same cells, and no cell runs as a formula", () => {
    const rows = [["Item", "Note"], ["=HYPERLINK(\"http://evil.example\")", "+44 20 7946 0000"], ["-10% lager", "@home; \"quoted\", ale\nline two"], ["Timothy Taylor's", "£4.80"]];
    const csv = sheetCsv(rows);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""http://evil.example"")",\'+44 20 7946 0000\r\n');
    for (const line of csv.slice(1).split("\r\n")) expect(line).not.toMatch(/^"?[=+\-@]/);
    expect(readSheetText(csv)).toEqual(rows);
  });

  it("reads a quote that never closes as a plain character, so the rows after it stay rows", () => {
    expect(readSheetText('Item,Pack\n"Guinness,keg\nMadri,keg\nPizza base,""\nPeroni,case')).toEqual([
      ["Item", "Pack"], ['"Guinness', "keg"], ["Madri", "keg"], ["Pizza base", ""], ["Peroni", "case"],
    ]);
  });

  it("keeps every row when two cells open a quote that never closes on its own row", () => {
    expect(readSheetText('Item,Supplier,Pack\n"Old Hen,Greene King,firkin\nMadri,Molson Coors,11 gal keg\nPeroni,Matthew Clark,24 x 330 ml\n"Late Red,Fuller\'s,firkin\nDoom Bar,Sharp\'s,firkin')).toEqual([
      ["Item", "Supplier", "Pack"], ['"Old Hen', "Greene King", "firkin"], ["Madri", "Molson Coors", "11 gal keg"], ["Peroni", "Matthew Clark", "24 x 330 ml"],
      ['"Late Red', "Fuller's", "firkin"], ["Doom Bar", "Sharp's", "firkin"],
    ]);
    // A cell of two lines still reads as one cell: its quote closes at the end of the cell.
    expect(readSheetText('Item,Note\n"Old Hen\nbest bitter",cask\nMadri,keg')).toEqual([["Item", "Note"], ["Old Hen\nbest bitter", "cask"], ["Madri", "keg"]]);
  });

  it("says when the text is a picture or another file, not a sheet", () => {
    expect(isSheetText("Item\tSupplier\tPack\r\nGuinness\tFennel & Hart\t11 gal keg\r\n")).toBe(true);
    // A PNG, and UTF-16 with no mark, as they read when taken for Windows text.
    expect(isSheetText("\u2030PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR\u0000\u0000\u0002\u0000\u0008\u0006")).toBe(false);
    expect(isSheetText("I\u0000t\u0000e\u0000m\u0000,\u0000P\u0000a\u0000c\u0000k\u0000")).toBe(false);
  });

  it("steps through a cell of quotes once, however many it holds", () => {
    const trims = (text: string) => {
      const spy = vi.spyOn(String.prototype, "trim");
      readSheetText(text);
      const calls = spy.mock.calls.length;
      spy.mockRestore();
      return calls;
    };
    expect(trims(`x${'"'.repeat(20_000)},y`)).toBe(trims('x"",y'));
  });
});

describe("a stock list from a sheet", () => {
  it("finds the columns by the headings a pub uses, in any order, and drops the columns it has no field for", () => {
    const read = readStockSheet(tabbed([
      ["Supplier", "Customer", "Product", "Case size", "Min", "In stock", "Notes"],
      ["Fennel & Hart", "Dave Smith", "Guinness", "11 gal keg", "2", "1.5", "line 3"],
      ["Matthew Clark", "", "Gordon's gin", "70 cl bottle", "6.00", "", ""],
    ]));
    expect(read).toMatchObject({ headed: true, missing: [], rowCount: 2, problems: [], mapping: { name: 2, supplier: 0, pack: 3, par: 4, count: 5, tied: null } });
    expect(read.lines).toEqual([
      { row: 2, name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, parTyped: true, countTenths: 15, tied: false },
      { row: 3, name: "Gordon's gin", supplier: "Matthew Clark", pack: "70 cl bottle", parTenths: 60, parTyped: true, countTenths: null, tied: false },
    ]);
    expect(JSON.stringify(read.lines)).not.toContain("Dave");
    // A bare "Qty" may be what the pub ordered, so it is never read as the count. A par the sheet does not give is one pack, and says so.
    const ordered = readStockSheet(tabbed([["Item", "Supplier", "Pack", "Qty"], ["Guinness", "Fennel & Hart", "11 gal keg", "4"]]));
    expect(ordered.mapping.count).toBeNull();
    expect(ordered.lines).toMatchObject([{ parTenths: 10, parTyped: false, countTenths: null }]);
  });

  it("finds the headings under a title row, with their own separator, and skips the headings when they come again", () => {
    const read = readStockSheet([
      "The Lamb, stock list, December",
      "",
      "Item;Supplier;Pack;Par",
      "Guinness;Fennel & Hart;11 gal keg;2",
      "Item;Supplier;Pack;Par",
      "Madri;Molson Coors;11 gal keg;1",
    ].join("\n"));
    expect(read).toMatchObject({ headed: true, columns: ["Item", "Supplier", "Pack", "Par"], rowCount: 2, mapping: { name: 0, supplier: 1, pack: 2, par: 3 } });
    expect(read.lines.map((line) => [line.row, line.name])).toEqual([[4, "Guinness"], [6, "Madri"]]);
    // The title row is not lost without a word.
    expect(read.problems).toEqual([{ row: 1, name: "The Lamb, stock list, December", reason: "This row is above your headings." }]);
    // One pack that is written "case" does not turn a row of a sheet with no headings into headings.
    const bare = readStockSheet(tabbed([["Guinness", "Fennel & Hart", "11 gal keg"], ["Pizza base", "Brakes", "case"]]));
    expect(bare).toMatchObject({ headed: false, rowCount: 2 });
  });

  it("marks each line against the pub's list: new, held, or held and taking its first count", () => {
    const read = readStockSheet(tabbed([
      ["Item", "Supplier", "Pack", "Par", "In stock"],
      ["Guinness", "Fennel & Hart", "11 gal keg", "4", "3"],
      ["Madri", "Molson Coors", "11 gal keg", "2", "1"],
      ["Peroni", "Matthew Clark", "24 x 330 ml", "2", ""],
      ["Camden Hells", "Fennel & Hart", "50 L keg", "2", "2"],
      ["Tonic", "Matthew Clark", "24 x 200 ml", "2", "7"],
    ]));
    const marked = againstList(read.lines, [
      { name: "guinness", pack: "11 GAL keg", countTenths: 15, lastMove: 4 },
      { name: "Madri", pack: "11 gal keg", countTenths: null, lastMove: 0 },
      { name: "Peroni", pack: "24 x 330 ml", countTenths: null, lastMove: 0 },
      // Never counted, and a delivery has landed: a count from a sheet would write over it.
      { name: "Tonic", pack: "24 x 200 ml", countTenths: null, lastMove: 9 },
    ]);
    expect(marked.lines.map((line) => [line.name, line.onList, line.countLands])).toEqual([
      ["Guinness", true, false], ["Madri", true, true], ["Peroni", true, false], ["Camden Hells", false, true], ["Tonic", true, false],
    ]);
    expect(marked.fit).toEqual({ fresh: 1, held: 4, counts: 1, fits: 1 });
    expect(againstList(read.lines, Array.from({ length: 150 }, (_, at) => ({ name: `Ale ${at}`, pack: "firkin", countTenths: null, lastMove: 0 }))).fit)
      .toMatchObject({ fresh: 5, fits: 0 });
  });

  it("returns each row of a messy sheet that does not read with its reason, and guesses none", () => {
    const read = readStockSheet([
      "\uFEFFItem,Supplier,Pack,Par,In stock,Tied",
      'Guinness,Fennel & Hart,11 gal keg,2,1,no',
      ",,,,,",
      'Guinness , Fennel & Hart,11  GAL keg,3,2,',
      'Doom Bar,Sharp\'s,firkin,about 2,1,',
      "Peroni,Matthew Clark,24 x 330 ml,2,12 btl,",
      "Tonic,,24 x 200 ml,2,1,",
      ",Matthew Clark,70 cl bottle,1,1,",
      "House red,Matthew Clark,,1,1,",
      "Carling,Molson Coors,11 gal keg,0,1,",
      "Madri,Molson Coors,11 gal keg,2,1,maybe",
      'Stella,"AB InBev, UK",11 gal keg,2.5,0.25,yes',
      "Total,,,14,,",
    ].join("\r\n"));
    expect(read.lines).toEqual([{ row: 2, name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, parTyped: true, countTenths: 10, tied: false }]);
    expect(read.problems).toEqual([
      { row: 4, name: "Guinness", reason: "This is on your sheet twice." },
      { row: 5, name: "Doom Bar", reason: '"about 2" is not a par. Write packs like 2 or 2.5.' },
      { row: 6, name: "Peroni", reason: '"12 btl" is not a count. Write packs like 2 or 2.5.' },
      { row: 7, name: "Tonic", reason: "This row has no supplier." },
      { row: 8, name: "", reason: "This row has no name." },
      { row: 9, name: "House red", reason: "This row has no pack." },
      { row: 10, name: "Carling", reason: "Par is at least 0.1." },
      { row: 11, name: "Madri", reason: "Write yes or no under tied." },
      { row: 12, name: "Stella", reason: '"0.25" is not a count. Write packs like 2 or 2.5.' },
      { row: 13, name: "Total", reason: "This row has no pack." },
    ]);
  });

  it("asks when two columns could be one part of a line, and never takes a code for a name or a number for a pack", () => {
    // A column of codes is not a name.
    const coded = readStockSheet(tabbed([["Item", "Description", "Supplier", "Pack"], ["104422", "Guinness", "Fennel & Hart", "11 gal keg"]]));
    expect(coded).toMatchObject({ missing: [], mapping: { name: 1 } });
    expect(coded.lines.map((line) => line.name)).toEqual(["Guinness"]);
    // Two columns of words: the pub says which is the name.
    expect(readStockSheet(tabbed([["Item", "Description", "Supplier", "Pack"], ["GUI-11", "Guinness", "Fennel & Hart", "11 gal keg"]])))
      .toMatchObject({ missing: ["name"], lines: [] });
    // "Stock" may be what the till expects and "Count" what is on the shelf.
    const two = tabbed([["Item", "Supplier", "Pack", "Stock", "Count"], ["Guinness", "Fennel & Hart", "11 gal keg", "7", "3"]]);
    expect(readStockSheet(two)).toMatchObject({ missing: ["count"], mapping: { count: null }, lines: [] });
    expect(readStockSheet(two, { mapping: { count: 4 } }).lines.map((line) => line.countTenths)).toEqual([30]);
    // A pack is words, as on the form. A bare number came from another column.
    const packs = readStockSheet(tabbed([["Item", "Supplier", "Pack"], ["Limes", "Brakes", "each"], ["Peroni", "Matthew Clark", "12"]]));
    expect(packs.lines.map((line) => [line.name, line.pack])).toEqual([["Limes", "each"]]);
    expect(packs.problems).toEqual([{ row: 3, name: "Peroni", reason: '"12" is not a pack. Write it like 11 gal keg, 70 cl bottle or 24 x 330 ml.' }]);
  });

  it("says which column it could not find, and reads the sheet once the caller names it", () => {
    const sheet = tabbed([["Guinness", "11 gal keg", "2"], ["Madri", "11 gal keg", "1"]]);
    const first = readStockSheet(sheet);
    expect(first).toMatchObject({ headed: false, columns: ["Guinness", "11 gal keg", "2"], missing: ["name", "supplier", "pack"], lines: [], problems: [] });
    const fixed = readStockSheet(sheet, { mapping: { name: 0, pack: 1, par: 2, count: null }, supplier: "Molson Coors" });
    expect(fixed.missing).toEqual([]);
    expect(fixed.lines.map((line) => [line.row, line.name, line.supplier, line.parTenths])).toEqual([[1, "Guinness", "Molson Coors", 20], [2, "Madri", "Molson Coors", 10]]);
    // A column the sheet does not have is not a column.
    expect(readStockSheet(sheet, { mapping: { name: 7, pack: -1, supplier: 1.5 } }).missing).toEqual(["name", "supplier", "pack"]);
  });
});

describe("supplier costs from a sheet", () => {
  it("reads a supplier's file: a line total as it is, and never a column with VAT inside", () => {
    const read = readCostSheet([
      "Invoice Date;Description;Pack Size;Qty;Unit Price;Net (£);VAT;Total (inc VAT)",
      '03/12/2026;Guinness;11 gal keg;2;"142,50";"285,00";"57,00";"342,00"',
      "3 Dec 2026;Gordon's gin;70cl;6;15.50;93.00;18.60;111.60",
    ].join("\n"), TODAY, { supplier: "Fennel & Hart" });
    expect(read).toMatchObject({ headed: true, missing: [], problems: [], mapping: { name: 1, supplier: null, pack: 2, quantity: 3, packCost: 4, total: 5, date: 0 } });
    expect(read.lines).toEqual([
      { row: 2, supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 2, costPence: 28500, invoiceDate: "2026-12-03" },
      { row: 3, supplier: "Fennel & Hart", product: "Gordon's gin", pack: "70cl", quantity: 6, costPence: 9300, invoiceDate: "2026-12-03" },
    ]);

    // Beside a VAT column a bare "Total" may hold the VAT. It is never guessed: the net column or the unit price is read, or the caller names the column.
    const head = "Date,Supplier,Product,Pack,Qty";
    const row = "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2";
    const costs = (headings: string, cells: string) => readCostSheet(`${head},${headings}\n${row},${cells}`, TODAY).lines.map((line) => line.costPence);
    expect(costs("Unit Price,Net,VAT,Total", "142.50,285.00,57.00,342.00")).toEqual([28500]);
    expect(costs("Unit Price,VAT,Total", "142.50,57.00,342.00")).toEqual([28500]);
    expect(costs("VAT,Total ex VAT", "57.00,285.00")).toEqual([28500]);
    expect(costs("Total", "285.00")).toEqual([28500]);
    expect(readCostSheet(`${head},VAT,Total\n${row},57.00,342.00`, TODAY)).toMatchObject({ missing: ["packCost"], lines: [] });
    // However the sheet writes its VAT column.
    for (const vat of ["V.A.T.", "20% VAT", "Line VAT", "Sales Tax", "Total VAT", "VAT @ 20%", "Tax"]) {
      expect(costs(`Unit Price,${vat},Total`, "142.50,57.00,342.00"), vat).toEqual([28500]);
    }
    // "Tax point" is a date, not a VAT column.
    expect(readCostSheet("Tax point,Supplier,Product,Pack,Qty,Total\n01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,285.00", TODAY).lines.map((line) => line.costPence)).toEqual([28500]);
    // Two columns with one name: the one that says the VAT is out is the cost.
    expect(costs("Price,Price ex VAT", "171.00,142.50")).toEqual([28500]);
    expect(costs("Cost (ex. VAT),Cost", "142.50,171.00")).toEqual([28500]);
    expect(costs("Total,Total exc VAT", "342.00,285.00")).toEqual([28500]);
  });

  it("never guesses a cost from \"Each\", \"Price each\" or a bare \"Price\": the pub names that column", () => {
    const head = "Date,Supplier,Product,Pack,Qty";
    const row = "01/12/2026,Matthew Clark,House red,6 x 75 cl,2";
    for (const heading of ["Each", "Price each", "Price"]) {
      const read = readCostSheet(`${head},${heading}\n${row},6.90`, TODAY);
      expect(read, heading).toMatchObject({ missing: ["packCost"], lines: [] });
    }
    // The pub names the column. The pack holds six, so it also says what the price is for.
    expect(readCostSheet(`${head},Price\n${row},41.40`, TODAY, { mapping: { packCost: 5 } })).toMatchObject({ missing: ["costPer"], lines: [] });
    expect(readCostSheet(`${head},Price\n${row},41.40`, TODAY, { mapping: { packCost: 5 }, costPer: "pack" }).lines.map((line) => line.costPence)).toEqual([8280]);
    expect(readCostSheet(`${head},Price\n${row},6.90`, TODAY, { mapping: { packCost: 5 }, costPer: "unit" }).lines.map((line) => line.costPence)).toEqual([8280]);
  });

  it("reads a pub's own price list: a cost is for one pack, times the quantity when the sheet has one", () => {
    const list = tabbed([["Product", "Supplier", "Pack", "Cost ex VAT"], ["Guinness", "Fennel & Hart", "11 gal keg", "£142.50"]]);
    expect(readCostSheet(list, TODAY).missing).toEqual(["date"]);
    expect(readCostSheet(list, TODAY, { date: "2026-12-01" }).lines).toEqual([
      { row: 2, supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 14250, invoiceDate: "2026-12-01" },
    ]);
    const counted = tabbed([["Date", "Item", "Supplier", "Pack", "Qty", "Case price"], ["01/12/26", "Guinness", "Fennel & Hart", "11 gal keg", "3.0", "142.50"]]);
    expect(readCostSheet(counted, TODAY).lines[0]).toMatchObject({ quantity: 3, costPence: 42750, invoiceDate: "2026-12-01" });
    // A price with VAT inside is not a cost, so the sheet has none.
    expect(readCostSheet(tabbed([["Date", "Item", "Supplier", "Pack", "Price inc VAT"], ["01/12/26", "Guinness", "Fennel & Hart", "11 gal keg", "171.00"]]), TODAY).missing).toEqual(["packCost"]);
  });

  const stored = (rows: string[], answers = {}) => readCostSheet(rows.join("\n"), TODAY, answers).lines.map((line) => [line.pack, line.quantity, line.costPence]);
  const reasons = (rows: string[], answers = {}) => readCostSheet(rows.join("\n"), TODAY, answers).problems.map((problem) => problem.reason);
  const missing = (rows: string[], answers = {}) => readCostSheet(rows.join("\n"), TODAY, answers).missing;

  it("reads the column that names the pack as the pack cost, in any column order", () => {
    expect(stored(["Product,Supplier,Pack,Case price,Unit price,Date", "Peroni,Matthew Clark,24 x 330ml,25.20,1.05,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
    expect(stored(["Product,Supplier,Pack,Unit cost,Case cost,Date", "Peroni,Matthew Clark,24 x 330ml,1.05,25.20,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
    expect(stored(["Product,Supplier,Pack,Cost,Case cost,Date", "Peroni,Matthew Clark,24 x 330ml,1.05,25.20,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
    expect(stored(["Product,Supplier,Pack,Qty,Case price,Unit price,Date", "Peroni,Matthew Clark,24 x 330ml,3,25.20,1.05,01/12/2026"])).toEqual([["24 x 330ml", 3, 7560]]);
  });

  it("asks what a cost is for when its heading does not say and a pack holds more than one", () => {
    const sheet = ["Product,Supplier,Pack,Unit price,Date", "Peroni,Matthew Clark,24 x 330ml,1.05,01/12/2026", "Guinness,Fennel & Hart,11 gal keg,142.50,01/12/2026"];
    expect(readCostSheet(sheet.join("\n"), TODAY)).toMatchObject({ missing: ["costPer"], lines: [] });
    expect(stored(sheet, { costPer: "unit" })).toEqual([["24 x 330ml", 1, 2520], ["11 gal keg", 1, 14250]]);
    expect(stored(sheet, { costPer: "pack" })).toEqual([["24 x 330ml", 1, 105], ["11 gal keg", 1, 14250]]);
    // A pack of one reads one way.
    expect(stored(sheet.slice(0, 1).concat(sheet.slice(2)))).toEqual([["11 gal keg", 1, 14250]]);
    // A heading that names the bottle is for one bottle, and the pack states how many.
    expect(stored(["Product,Supplier,Pack,Bottle price,Date", "Peroni,Matthew Clark,24 x 330ml,1.05,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
  });

  it("refuses a row whose total is not the quantity times the cost, and lets a total settle what the cost is for", () => {
    const head = "Date,Supplier,Product,Pack,Qty,Unit cost,Total";
    expect(reasons([head, "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,142.50,342.00"]))
      .toEqual(["2 at 142.50 comes to 285.00, but the total says 342.00. Check which is right."]);
    expect(stored([head, "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,142.50,342.00"])).toEqual([]);
    expect(stored([head, "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,142.50,285.00"])).toEqual([["11 gal keg", 2, 28500]]);
    // Two cases of 24 at 1.05 a bottle: the total says which the cost is.
    expect(stored([head, "01/12/2026,Matthew Clark,Peroni,24 x 330ml,2,1.05,50.40"])).toEqual([["24 x 330ml", 2, 5040]]);
    expect(stored([head, "01/12/2026,Matthew Clark,Peroni,24 x 330ml,2,25.20,50.40"])).toEqual([["24 x 330ml", 2, 5040]]);
    expect(reasons([head, "01/12/2026,Matthew Clark,Peroni,24 x 330ml,2,1.05,"])).toEqual(["Say whether this cost is for the pack or for one of the 24 in it."]);
  });

  it("reads a heading of two rows, and never picks between two cost columns the headings do not tell apart", () => {
    const merged = readCostSheet(["Item,Supplier,Pack,Qty,Cost,,Date", ",,,,inc VAT,ex VAT,", "Guinness,Fennel,11 gal keg,2,171.00,142.50,01/12/2026"].join("\n"), TODAY);
    expect(merged).toMatchObject({ missing: [], problems: [], columns: ["Item", "Supplier", "Pack", "Qty", "Cost inc VAT", "Cost ex VAT", "Date"], mapping: { packCost: 5 } });
    expect(merged.lines.map((line) => line.costPence)).toEqual([28500]);
    expect(missing(["Item,Supplier,Pack,Qty,Cost,Cost,Date", "Guinness,Fennel,11 gal keg,2,171.00,142.50,01/12/2026"])).toEqual(["packCost"]);
    // A row of words under the headings that are not headings stays a row.
    expect(reasons(["Item,Supplier,Pack,Cost,Date", "Draught,,,,", "Guinness,Fennel,11 gal keg,142.50,01/12/2026"])).toEqual(["This row has no supplier."]);
  });

  it("reads the number in a case as part of the pack, not as how many were bought", () => {
    expect(stored(["Product,Supplier,Size,Units,Case price,Date", "Peroni,Matthew Clark,330ml,24,25.20,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
    expect(stored(["Product,Supplier,Size,Case qty,Case cost,Date", "Peroni,Matthew Clark,330ml,24,25.20,01/12/2026"])).toEqual([["24 x 330ml", 1, 2520]]);
    expect(stored(["Product,Supplier,Size,Qty,Per case,Case cost,Date", "Peroni,Matthew Clark,330ml,3,24,25.20,01/12/2026"])).toEqual([["24 x 330ml", 3, 7560]]);
    // A case price with no number in the case is not a cost for one bottle.
    expect(reasons(["Product,Supplier,Size,Case cost,Date", "Peroni,Matthew Clark,330ml,25.20,01/12/2026"]))
      .toEqual(["A case price needs the number in the case. Write the pack like 24 x 330 ml."]);
    // The pack and the column disagree.
    expect(reasons(["Product,Supplier,Pack,Units,Case price,Date", "Peroni,Matthew Clark,24 x 330ml,12,25.20,01/12/2026"]))
      .toEqual(["The pack says 24 and the sheet says 12 in a pack. Correct one of them."]);
    // "Units" beside a bare cost may be how many were bought or how many are in a pack.
    const bare = ["Product,Supplier,Pack,Units,Cost,Date", "Guinness,Fennel & Hart,11 gal keg,2,142.50,01/12/2026"];
    expect(missing(bare)).toEqual(["quantity"]);
    expect(stored(bare, { mapping: { quantity: 3 } })).toEqual([["11 gal keg", 2, 28500]]);
  });

  it("takes VAT off a cost only at the rate the caller gives, and says what it stores", () => {
    const sheet = ["Date,Supplier,Product,Pack,Cost inc VAT", "01/12/2026,Fennel & Hart,Guinness,11 gal keg,171.00"];
    // A column that says VAT is inside is never chosen without the pub.
    expect(missing(sheet)).toEqual(["packCost"]);
    expect(readCostSheet(sheet.join("\n"), TODAY, { mapping: { packCost: 4 } })).toMatchObject({ missing: ["vatPercent"], lines: [] });
    const net = readCostSheet(sheet.join("\n"), TODAY, { mapping: { packCost: 4 }, vatPercent: 20 });
    expect(net.lines.map((line) => line.costPence)).toEqual([14250]);
    expect(net.reading).toEqual({ costPer: "pack", total: false, vatPercentOff: 20, dayOrder: "dmy", daySure: false });
    // The caller may say the heading is wrong and the cost has no VAT in it.
    expect(stored(sheet, { mapping: { packCost: 4 }, vatPercent: 0 })).toEqual([["11 gal keg", 1, 17100]]);
    // A bare total beside a VAT column, named by hand, is asked too.
    const total = ["Date,Supplier,Product,Pack,Qty,VAT,Total", "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,57.00,342.00"];
    expect(missing(total, { mapping: { total: 6 } })).toEqual(["vatPercent"]);
    expect(stored(total, { mapping: { total: 6 }, vatPercent: 20 })).toEqual([["11 gal keg", 2, 28500]]);
    expect(missing(sheet, { mapping: { packCost: 4 }, vatPercent: 120 })).toEqual(["vatPercent"]);
  });

  it("says which day order it used, and whether the sheet settles it", () => {
    const head = "Date,Supplier,Product,Pack,Quantity,Total ex VAT";
    const reading = (...days: string[]) => readCostSheet([head, ...days.map((day) => `${day},Fennel & Hart,Guinness ${day},11 gal keg,1,142.50`)].join("\n"), TODAY).reading;
    expect(reading("03/12/2026", "05/11/2026")).toMatchObject({ dayOrder: "dmy", daySure: false });
    expect(reading("03/12/2026", "25/11/2026")).toMatchObject({ dayOrder: "dmy", daySure: true });
    expect(reading("2026-12-03", "3 Dec 2026", "05/05/2026")).toMatchObject({ dayOrder: "dmy", daySure: true });
    expect(readCostSheet([head, "03/12/2026,Fennel & Hart,Guinness,11 gal keg,1,142.50"].join("\n"), TODAY, { dayOrder: "mdy" }).reading).toMatchObject({ dayOrder: "mdy", daySure: true });
  });

  it("reads a row that is on the sheet twice as one line", () => {
    const sheet = ["Date,Supplier,Product,Pack,Quantity,Total ex VAT", "01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,285.00", "01/12/2026,Fennel & Hart,guinness,11 GAL keg,2,285.00", "02/12/2026,Fennel & Hart,Guinness,11 gal keg,2,285.00"];
    expect(stored(sheet)).toEqual([["11 gal keg", 2, 28500], ["11 gal keg", 2, 28500]]);
    expect(readCostSheet(sheet.join("\n"), TODAY).problems).toEqual([{ row: 3, name: "guinness", reason: "This is on your sheet twice." }]);
  });

  it("refuses a row whose pack, quantity, cost or date does not read", () => {
    const read = readCostSheet(tabbed([
      ["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"],
      ["2026-12-01", "Fennel & Hart", "Guinness", "keg", "2", "285.00"],
      ["2026-12-01", "Fennel & Hart", "Guinness", "11 gal keg", "2.5", "285.00"],
      ["2026-12-01", "Fennel & Hart", "Guinness", "11 gal keg", "", "285.00"],
      ["2026-12-01", "Fennel & Hart", "Credit note", "11 gal keg", "1", "-142.50"],
      ["2026-12-01", "Fennel & Hart", "Free stock", "11 gal keg", "1", ""],
      ["32/12/2026", "Fennel & Hart", "Guinness", "11 gal keg", "1", "142.50"],
      ["31/12/2026", "Fennel & Hart", "Guinness", "11 gal keg", "1", "142.50"],
      ["", "Fennel & Hart", "Guinness", "11 gal keg", "1", "142.50"],
      ["2026-12-01", "Fennel & Hart", "Guinness", "11 gal keg", "1", "142.50"],
    ]), TODAY);
    expect(read.lines.map((line) => line.row)).toEqual([10]);
    expect(read.problems.map((problem) => problem.reason)).toEqual([
      "Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.",
      '"2.5" is not a quantity. Write whole packs, like 3.',
      "This row has no quantity.",
      '"-142.50" is not a cost. Write it without VAT, like 142.50.',
      "This row has no cost.",
      '"32/12/2026" is not a day up to today. Write it like 31/12/2026.',
      '"31/12/2026" is not a day up to today. Write it like 31/12/2026.',
      "This row has no date.",
    ]);
  });

  it("reads a day the way a UK sheet writes it", () => {
    expect(["2026-12-03", "3/12/2026", "03.12.26", "03-Dec-26", "3rd December 2026", "3 Sept, 2026", "2026-12-03 14:05", "03/12/2026 09:30:00"].map((typed) => readSheetDay(typed)))
      .toEqual(["2026-12-03", "2026-12-03", "2026-12-03", "2026-12-03", "2026-12-03", "2026-09-03", "2026-12-03", "2026-12-03"]);
    expect(["", "soon", "3 Decade 2026", "46012", "12/2026"].map((typed) => readSheetDay(typed))).toEqual([null, null, null, null, null]);
    // A year of two digits is 20yy after slashes, dots or a month name. 26-12-03 reads two ways, so a day with dashes needs its year in full.
    expect(["03/12/26", "03.12.26", "3 Dec 26", "03-12-2026"].map((typed) => readSheetDay(typed))).toEqual(["2026-12-03", "2026-12-03", "2026-12-03", "2026-12-03"]);
    expect(["26-12-03", "03-12-26", "3/12-26"].map((typed) => readSheetDay(typed))).toEqual([null, null, null]);
    expect(readSheetDay("12/25/2026", "mdy")).toBe("2026-12-25");
  });

  it("asks which comes first when a row reads only month first, and never reads half a column each way", () => {
    const sheet = tabbed([
      ["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"],
      ["12/03/2026", "Fennel & Hart", "Guinness", "11 gal keg", "1", "142.50"],
      ["12/25/2026", "Fennel & Hart", "Madri", "11 gal keg", "1", "120.00"],
    ]);
    expect(readCostSheet(sheet, TODAY)).toMatchObject({ missing: ["dayOrder"], lines: [], problems: [] });
    expect(readCostSheet(sheet, TODAY, { dayOrder: "mdy" }).lines.map((line) => line.invoiceDate)).toEqual(["2026-12-03", "2026-12-25"]);
    const dayFirst = readCostSheet(sheet, TODAY, { dayOrder: "dmy" });
    expect(dayFirst.lines.map((line) => line.invoiceDate)).toEqual(["2026-03-12"]);
    expect(dayFirst.problems).toEqual([{ row: 3, name: "Madri", reason: '"12/25/2026" is not a day up to today. Write it like 31/12/2026.' }]);
  });

  it("refuses a cell that is too long before it reads it", () => {
    const replace = vi.spyOn(String.prototype, "replace");
    expect(readSheetDay(`2026-12-03 1${"1:11\n".repeat(38_000)}`)).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
    const long = `"03/12/2026 ${"1:11\n".repeat(38_000)}"`;
    const read = readCostSheet(`Date,Supplier,Product,Pack,Quantity,Total ex VAT\n${long},Fennel & Hart,Guinness,11 gal keg,1,142.50`, TODAY);
    expect(read.lines).toEqual([]);
    expect(read.problems).toEqual([{ row: 2, name: "Guinness", reason: "A cell on this row is too long to read." }]);
  });
});

// A pub's own sheet: cells pasted from a spreadsheet or a CSV file from a till
// read into stock lines. A row that does not read comes back with its reason
// and is never guessed.

import { describe, expect, it, vi } from "vitest";

import { againstList, readStockSheet } from "@/lib/pubImport";
import { decodeSheetBytes, isSheetText, readSheetRows, sheetCsv } from "@/lib/sheetText";

const readSheetText = (text: string, separator?: string) => readSheetRows(text, separator).map((row) => row.cells);
const tabbed = (rows: string[][]) => rows.map((row) => row.join("\t")).join("\r\n");

describe("the cells of a sheet", () => {
  it("reads cells copied from a spreadsheet, with Windows line ends and a cell that holds a line end", () => {
    const pasted = 'Item\tSupplier\tPack\r\nGuinness\tFennel & Hart\t11 gal keg\r\n\r\n"Tayto\ncheese & onion"\tHancocks\t"32 x 37.5 g ""box"""\r\n6" pizza base\tBrakes\tcase\r\n';
    expect(readSheetText(pasted)).toEqual([
      ["Item", "Supplier", "Pack"],
      ["Guinness", "Fennel & Hart", "11 gal keg"],
      ["Tayto\ncheese & onion", "Hancocks", '32 x 37.5 g "box"'],
      ['6" pizza base', "Brakes", "case"],
    ]);
    // A row keeps the number the pub sees beside it, past a blank line and a cell of two lines.
    expect(readSheetRows(pasted).map((row) => [row.row, row.lines])).toEqual([[1, 1], [2, 1], [4, 2], [6, 1]]);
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
    // A short sheet of curly apostrophes has few zero bytes, and they are still all on one side.
    // A name with a character whose low byte is zero, such as \u0100, puts a zero on the other side.
    for (const unmarked of ["Item\tSupplier\tPack\r\nJ\u00e4germeister\tMatthew Clark\t70 cl bottle", "Item,Pack\nA\u2019s,k\nB\u2019s,k\nC\u2019s,k\n", "Item,Pack\n\u0100le,11 gal keg\nGuinness,11 gal keg"]) {
      for (const encoding of ["utf16le", "utf16be"] as const) {
        const bytes = Buffer.from(unmarked, "utf16le");
        if (encoding === "utf16be") bytes.swap16();
        expect(readSheetText(decodeSheetBytes(new Uint8Array(bytes))), encoding).toEqual(readSheetText(unmarked));
      }
    }
  });

  it("reads a CSV file with a byte-order mark, quoted commas and blank lines, in commas or semicolons", () => {
    expect(readSheetText('\uFEFFItem,Supplier,Cost\n"Smith, John & Sons bitter", Carlsberg ,"1,420.50"\n\n ,,\nLager,Molson,96\n\n')).toEqual([
      ["Item", "Supplier", "Cost"],
      ["Smith, John & Sons bitter", "Carlsberg", "1,420.50"],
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

  it("keeps the quotes that are part of a name: a quote closes a cell only at the end of the cell", () => {
    expect(readSheetText('"Big" lager,Booker,11 gal keg\n"Old" "Hen",Greene King,firkin\n"Late" , Fuller\'s,firkin')).toEqual([
      ['"Big" lager', "Booker", "11 gal keg"], ['"Old" "Hen"', "Greene King", "firkin"], ["Late", "Fuller's", "firkin"],
    ]);
    expect(readSheetText(sheetCsv([['"Big" lager', '"Old" "Hen"', '"']]))).toEqual([['"Big" lager', '"Old" "Hen"', '"']]);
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
    const firstCase = readStockSheet("Ale,Booker,case\nLager,Booker,keg", { mapping: { name: 0, supplier: 1, pack: 2 } });
    expect(firstCase.lines.map((line) => line.name)).toEqual(["Ale", "Lager"]);
    expect(bare).toMatchObject({ headed: false, rowCount: 2 });
  });

  it("does not save a customer as a product when the sheet changes columns", () => {
    const read = readStockSheet([
      "Customer,Item,Supplier,Pack", "Smith, Dave,Ale,Booker,keg", "Item,Customer,Supplier,Pack", "Wine,Jane,Booker,case",
    ].join("\n"));
    expect(read.lines).toEqual([]);
    expect(read.problems.map(({ row }) => row)).toEqual([2, 3, 4]);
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

  it("explains counts above the stock limit and never clips a pack to a different product", () => {
    const read = readStockSheet(`Item,Supplier,Pack,Count\nAle,Booker,keg,1000\nBeer,Booker,${"x".repeat(41)},4`);
    expect(read.problems).toMatchObject([{ row: 2, reason: expect.stringContaining("999") }, { row: 3 }]);
    expect(read.lines).toEqual([]);
  });

  it("asks when two columns could be one part of a line", () => {
    // A code beside a name, or a name beside tasting notes: the pub says which is the name.
    for (const row of [["104422", "Guinness"], ["GUI-11", "Guinness"], ["1664", "French lager"]]) {
      expect(readStockSheet(tabbed([["Item", "Description", "Supplier", "Pack"], [...row, "Fennel & Hart", "11 gal keg"]]))).toMatchObject({ missing: ["name"], lines: [] });
    }
    // "Stock" may be what the till expects and "Count" what is on the shelf.
    const two = tabbed([["Item", "Supplier", "Pack", "Stock", "Count"], ["Guinness", "Fennel & Hart", "11 gal keg", "7", "3"]]);
    expect(readStockSheet(two)).toMatchObject({ missing: ["count"], mapping: { count: null }, lines: [] });
    expect(readStockSheet(two, { mapping: { count: 4 } }).lines.map((line) => line.countTenths)).toEqual([30]);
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

describe("round five: the stock faults of the third reviewer", () => {
  it("8 never reads rows as one cell without a word: a stray quote and a later inch mark", () => {
    const read = readStockSheet([
      "Item,Supplier,Pack",
      '"Guinness,Fennel & Hart,11 gal keg',
      "Madri,Molson Coors,11 gal keg",
      "Peroni,Matthew Clark,24 x 330 ml",
      'Tap handle 6",Fennel & Hart,each',
      "Camden Hells,Fennel & Hart,50 L keg",
    ].join("\n"));
    expect(read.lines.map((line) => [line.row, line.name])).toEqual([[6, "Camden Hells"]]);
    expect(read.problems).toEqual([{
      row: 2, name: "Guinness,Fennel & Hart,11 gal keg",
      reason: "Rows 2 to 5 of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes.",
    }]);
  });

  it("9 reads back what the export writes: a cell that starts with an apostrophe and a formula sign", () => {
    const rows = [["Item"], ["'=apostrophe"], ["=SUM(A1)"], ["''+double"], ["'plain"], ["O'Hara's"]];
    expect(readSheetText(sheetCsv(rows))).toEqual(rows);
  });

  it("10 asks which column is the name when two could be, whatever they hold", () => {
    const read = readStockSheet(tabbed([["Product", "Description", "Supplier", "Pack"], ["1664", "French lager", "Carlsberg", "11 gal keg"]]));
    expect(read).toMatchObject({ missing: ["name"], mapping: { name: null }, lines: [] });
    expect(readStockSheet(tabbed([["Product", "Description", "Supplier", "Pack"], ["1664", "French lager", "Carlsberg", "11 gal keg"]]), { mapping: { name: 0 } }).lines.map((line) => line.name)).toEqual(["1664"]);
  });

  it("12 takes every pack the stock form takes, reads Product Description as the name, and names the columns it does not read", () => {
    const read = readStockSheet(tabbed([
      ["Product Description", "Supplier", "Pack", "Qty", "Regular"],
      ["Schweppes tonic", "Booker", "1000ml", "4", "Dave"], ["Peroni", "Booker", "case of 12", "2", ""], ["Guinness", "Fennel & Hart", "keg", "1", ""], ["Limes", "Brakes", "12", "1", ""],
    ]));
    expect(read.lines.map((line) => [line.name, line.pack])).toEqual([["Schweppes tonic", "1000ml"], ["Peroni", "case of 12"], ["Guinness", "keg"], ["Limes", "12"]]);
    expect(read).toMatchObject({ problems: [], unread: ["Qty", "Regular"] });
  });

  it("12 a sheet with no pack column takes one pack for every row", () => {
    const epos = tabbed([["Product", "Supplier", "On hand"], ["Guinness", "Fennel & Hart", "3"], ["Madri", "Molson Coors", "2"]]);
    expect(readStockSheet(epos)).toMatchObject({ missing: ["pack"], lines: [] });
    expect(readStockSheet(epos, { pack: "11 gal keg" }).lines.map((line) => [line.name, line.pack, line.countTenths])).toEqual([["Guinness", "11 gal keg", 30], ["Madri", "11 gal keg", 20]]);
  });
});

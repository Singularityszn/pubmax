// Ten sheets as pubs keep them, each with the answers a person gives on the costs sheet screen and what is then
// stored. The unit test applies the answers to the screen's starting values. The browser pass gives them by hand.
// Sheet 5 of the ten is the pub's own stock sheet: it goes in through the stock screen.

import type { CostRole } from "@/lib/costSheet";
import { sheetCsv } from "@/lib/sheetText";

export type CostSheetStep =
  | { column: number; role: CostRole | null }
  | { supplier: string }
  | { date: string }
  | { costFor: "pack" | "unit" | "row" }
  | { vat: "out" | "in" }
  | { figures: "point" | "comma" };

export type RealCostSheet = {
  /** Its number among the ten. */
  sheet: number;
  name: string;
  text: string;
  /** What the person answers, in the order of the screen. Each is one choice or one typed field. */
  steps: CostSheetStep[];
  /** `quantity x product, pack = pence` for each stored line. */
  stored: string[];
  leftOut: number;
};

const csv = (rows: string[]) => rows.join("\r\n");
const tabbed = (rows: string[][]) => rows.map((row) => row.join("\t")).join("\r\n");

export const REAL_COST_SHEETS: RealCostSheet[] = [
  {
    sheet: 1,
    name: "a brewery invoice export, with a title, a total row and no figure but the total of each row",
    text: csv([
      "Fennel & Hart Brewery,,,,,,",
      "Invoice 104422,,,Date,03/12/2026,,",
      "Code,Description,Pack,Qty,Net Amount,VAT,Gross",
      "GUI11,Guinness Draught,11 gal keg,2,285.00,57.00,342.00",
      "MAD11,Madri Excepcional,11 gal keg,1,151.20,30.24,181.44",
      "HEL50,Camden Hells,50 L keg,3,354.00,70.80,424.80",
      ",,,Total,790.20,158.04,948.24",
    ]),
    steps: [{ column: 4, role: "cost" }, { supplier: "Fennel & Hart" }, { date: "2026-12-03" }, { costFor: "row" }, { vat: "out" }],
    stored: ["2 x Guinness Draught, 11 gal keg = 28500", "1 x Madri Excepcional, 11 gal keg = 15120", "3 x Camden Hells, 50 L keg = 35400"],
    leftOut: 1,
  },
  {
    sheet: 2,
    name: "a cash and carry receipt, Booker style, with crisps that have no volume",
    text: csv([
      "Qty,Item Description,Pack Size,Price,VAT Code,Value",
      "2,Coca-Cola Classic,24 x 330ml,13.99,A,27.98",
      "1,Schweppes Tonic Water,24 x 200ml,9.49,A,9.49",
      "3,Walkers Ready Salted,32 x 32.5g,11.29,A,33.87",
      "1,Peroni Nastro Azzurro,24 x 330ml,25.20,A,25.20",
    ]),
    steps: [{ column: 3, role: "cost" }, { supplier: "Booker" }, { date: "2026-12-10" }, { costFor: "pack" }, { vat: "out" }],
    stored: ["2 x Coca-Cola Classic, 24 x 330ml = 2798", "1 x Schweppes Tonic Water, 24 x 200ml = 949", "1 x Peroni Nastro Azzurro, 24 x 330ml = 2520"],
    leftOut: 1,
  },
  {
    sheet: 3,
    name: "a Matthew Clark price list, with the size of one bottle and the number in a case in two columns",
    text: csv([
      "Matthew Clark Price List - December 2026,,,,",
      "Product Code,Product Name,Size,Case Size,Price ex VAT",
      "104567,Peroni Nastro Azzurro,330ml,24,25.20",
      "104890,J\u00e4germeister,70cl,6,98.70",
      "105112,Fever-Tree Tonic,200ml,24,14.80",
    ]),
    steps: [{ supplier: "Matthew Clark" }, { date: "2026-12-01" }, { costFor: "pack" }, { vat: "out" }],
    stored: ["1 x Peroni Nastro Azzurro, 24 x 330ml = 2520", "1 x J\u00e4germeister, 6 x 70cl = 9870", "1 x Fever-Tree Tonic, 24 x 200ml = 1480"],
    leftOut: 0,
  },
  {
    sheet: 4,
    name: "a Matthew Clark invoice, with a case price, a line net, the VAT and a line total",
    text: csv([
      "Invoice Date,Product,Size,Cases,Case Price,Line Net,VAT,Line Total",
      "01/12/2026,Peroni Nastro Azzurro,24 x 330ml,2,25.20,50.40,10.08,60.48",
      "01/12/2026,J\u00e4germeister,6 x 70cl,1,98.70,98.70,19.74,118.44",
    ]),
    steps: [{ column: 4, role: "cost" }, { supplier: "Matthew Clark" }, { costFor: "pack" }, { vat: "out" }],
    stored: ["2 x Peroni Nastro Azzurro, 24 x 330ml = 5040", "1 x J\u00e4germeister, 6 x 70cl = 9870"],
    leftOut: 0,
  },
  {
    sheet: 6,
    name: "the pub's own cost sheet, with a price for one bottle and a column of notes",
    text: tabbed([
      ["Supplier", "Product", "Pack", "Bottle price", "Notes"],
      ["Matthew Clark", "Peroni", "24 x 330ml", "1.05", "Dave's favourite"],
      ["Matthew Clark", "Corona", "24 x 330ml", "1.12", ""],
      ["Fennel & Hart", "Guinness", "11 gal keg", "142.50", ""],
    ]),
    steps: [{ date: "2026-12-05" }, { costFor: "unit" }, { vat: "out" }],
    stored: ["1 x Peroni, 24 x 330ml = 2520", "1 x Corona, 24 x 330ml = 2688", "1 x Guinness, 11 gal keg = 14250"],
    leftOut: 0,
  },
  {
    sheet: 7,
    name: "a heading of two rows: Price over Net, VAT and Gross",
    text: csv([
      "Product,Pack,Qty,Price,,",
      ",,,Net,VAT,Gross",
      "Guinness,11 gal keg,2,142.50,28.50,171.00",
      "Peroni,24 x 330ml,3,25.20,5.04,30.24",
    ]),
    steps: [{ column: 3, role: "cost" }, { supplier: "Fennel & Hart" }, { date: "2026-12-03" }, { costFor: "pack" }, { vat: "out" }],
    stored: ["2 x Guinness, 11 gal keg = 28500", "3 x Peroni, 24 x 330ml = 7560"],
    leftOut: 0,
  },
  {
    sheet: 8,
    name: "a till export: semicolons, a comma for the decimal point and the stock on hand",
    text: csv([
      "PLU;Product;Category;Size;Unit Cost;Qty On Hand",
      "1001;Guinness;Draught;11 gal keg;142,50;4",
      "1002;Peroni;Bottles;330ml;1,05;48",
    ]),
    steps: [{ supplier: "Fennel & Hart" }, { date: "2026-12-12" }, { costFor: "pack" }, { vat: "out" }, { figures: "comma" }],
    stored: ["1 x Guinness, 11 gal keg = 14250", "1 x Peroni, 330ml = 105"],
    leftOut: 0,
  },
  {
    sheet: 9,
    name: "an order log kept in Google Sheets, with who ordered",
    text: tabbed([
      ["Date", "Supplier", "Item", "Pack", "Cases", "Cost per case", "Total", "Ordered by"],
      ["2026-12-01", "Matthew Clark", "Peroni", "24 x 330ml", "2", "\u00a325.20", "\u00a350.40", "Sue"],
      ["2026-12-01", "Matthew Clark", "Fever-Tree Tonic", "24 x 200ml", "1", "\u00a314.80", "\u00a314.80", "Sue"],
      ["08/12/2026", "Fennel & Hart", "Guinness", "11 gal keg", "2", "\u00a3142.50", "\u00a3285.00", "Dave"],
    ]),
    steps: [{ column: 5, role: "cost" }, { costFor: "pack" }, { vat: "out" }],
    stored: ["2 x Peroni, 24 x 330ml = 5040", "1 x Fever-Tree Tonic, 24 x 200ml = 1480", "2 x Guinness, 11 gal keg = 28500"],
    leftOut: 0,
  },
  {
    sheet: 10,
    name: "the costs file the app itself hands out: a total for each row and how many packs",
    text: sheetCsv([
      ["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"],
      ["2026-12-03", "Fennel & Hart", "Guinness", "11 gal keg", "2", "285.00"],
      ["2026-12-01", "Matthew Clark", "Peroni", "24 x 330ml", "3", "75.60"],
    ]),
    steps: [{ costFor: "row" }, { vat: "out" }],
    stored: ["2 x Guinness, 11 gal keg = 28500", "3 x Peroni, 24 x 330ml = 7560"],
    leftOut: 0,
  },
];

/** The pub's own stock sheet has no cost. It goes in through the stock screen, and the costs screen can store nothing from it. */
export const OWN_STOCK_SHEET = tabbed([
  ["Item", "Supplier", "Pack", "Par", "In stock"],
  ["Guinness", "Fennel & Hart", "11 gal keg", "3", "1.5"],
  ["Peroni", "Matthew Clark", "24 x 330ml", "4", "2"],
]);

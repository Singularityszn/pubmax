// A PDF MENU IS A MENU, and the words it states go through the same price rules
// as a served document.
//
// The first UK price crawl reached 839 PDFs across 400 hosts and read none of
// them, counting each as a page it could not use. These cases hold the reader
// that closed that gap, and the two ways it is allowed to answer nothing.

import { describe, expect, it } from "vitest";

import { readPdfText } from "@/lib/harvest/pdfText";
import {
  cheapestPerCategory, findUkPriceCandidates, pageStatesADrinksList, pageText, printedPageText, readVenueDrinkPrices,
} from "@/lib/harvest/ukPriceCrawl";

/**
 * The smallest valid PDF that carries a text layer, built here rather than
 * committed as a binary so the fixture's own contents are readable in the diff.
 */
function pdfStating(...pages: (readonly string[])[]): Uint8Array {
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((lines, index) => {
    const stream = `BT /F1 12 Tf 40 760 Td 14 TL\n${lines
      .map((line) => `(${line.replace(/([()\\])/g, "\\$1")}) Tj T*`)
      .join("\n")}\nET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n `)
    .join("\n")}\n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

describe("reading the words a PDF menu states", () => {
  it("keeps a printed name, pint column and bottle heading on their own PDF pages", async () => {
    const text = await readPdfText(pdfStating(
      ["Pints", "Guinness £6.40"],
      ["Madri £3.20", "House Merlot"],
      ["175ml £7.50", "Bottles", "Peroni £4.00"],
      ["Neck Oil pint £6.80"],
      ["Guinness 2/3 pint £4.50"],
    ));
    const source = text ?? "";
    const printed = printedPageText(source);
    const offsets = (body: string) => findUkPriceCandidates(body).map((row) => row.at);
    expect(offsets(pageText(source))).toEqual(offsets(printed.text));
    expect(pageText(source, true)).toBe(printed.text);
    expect(readVenueDrinkPrices(source, "text").kept).toMatchObject([
      { priceGbp: 6.4, servingSize: "pint" },
      { priceGbp: 3.2, servingSize: "unknown" },
      { priceGbp: 4, servingSize: "bottle" },
      { priceGbp: 6.8, servingSize: "pint" },
    ]);
  });

  it("refuses an over-budget document instead of keeping a price without its qualifier", async () => {
    const pages = Array.from({ length: 47 }, () => ["Wines"]);
    expect(await readPdfText(pdfStating(...pages, ["Guinness pint £4.50"], ["(2/3 pint)"]))).toBeNull();
    const dense = Array.from({ length: 45 }, () => "Wine ".repeat(16));
    expect(await readPdfText(pdfStating(["Guinness pint £4.50"], ...Array.from({ length: 40 }, () => dense)))).toBeNull();
  });

  // THE POINT OF THE LANE: what comes out goes through the ordinary rules, so a
  // PDF earns a row exactly where an HTML page would and nowhere else.
  it("hands that text to the same price rules a served page gets", async () => {
    const text = await readPdfText(
      pdfStating([
        "Drinks",
        "Neck Oil Session IPA pint - £6.20",
        "Guinness pint - £6.80",
        "House red wine 175ml - £7.50",
        "Aperol Spritz cocktail - £9.50",
        "Coca-Cola - £3.20",
      ]),
    );
    const reading = readVenueDrinkPrices(text ?? "");
    expect(pageStatesADrinksList(reading)).toBe(true);
    const priced = cheapestPerCategory(reading);
    expect(priced.filter((row) => row.category === "beer")).toEqual(expect.arrayContaining([
      expect.objectContaining({ drinkLabel: "Neck Oil Session IPA pint -", priceGbp: 6.2 }),
      expect.objectContaining({ drinkLabel: "Guinness pint -", priceGbp: 6.8 }),
    ]));
    expect(priced.find((row) => row.category === "wine")?.priceGbp).toBe(7.5);
  });

  it("keeps separate printed rows from changing neighbouring drink categories", async () => {
    const text = await readPdfText(
      pdfStating([
        "Drinks menu",
        "Guinness Draught pint £6.10",
        "Heineken 0.0% lager £5.00",
        "Camden Hells Lager pint £5.40",
        "Negroni on tap £9.00",
        "Espresso Martini on draught £10.00",
        "House red wine 175ml £6.50",
      ]),
    );
    const reading = readVenueDrinkPrices(text ?? "", "text");
    expect(reading.drops).toEqual([]);
    expect(pageStatesADrinksList(reading)).toBe(true);
    expect(reading.kept).toEqual([
      expect.objectContaining({ category: "beer", priceGbp: 6.1 }),
      expect.objectContaining({ category: "alcohol-free", priceGbp: 5, drinkLabel: "Heineken 0.0% lager" }),
      expect.objectContaining({ category: "beer", priceGbp: 5.4, drinkLabel: "Camden Hells Lager pint" }),
      expect.objectContaining({ category: "cocktail", priceGbp: 9, drinkLabel: "Negroni on tap" }),
      expect.objectContaining({ category: "cocktail", priceGbp: 10, drinkLabel: "Espresso Martini on draught" }),
      expect.objectContaining({ category: "wine", priceGbp: 6.5, drinkLabel: "House red wine", servingSize: "175ml" }),
    ]);
  });
});

it.each([
  "Guinness pint £6.20; 2/3 pint Kernel stout £6.00",
  "Kernel stout £6.0 (one-third pint); Guinness pint £6.20",
])("holds the PDF line and its neighbour beside a fraction: %s", async (line) => {
  const text = await readPdfText(pdfStating([
    line,
    "Madri pint £6.40", "Neck Oil pint £6.80", "House red wine 175ml £7.50",
  ]));
  const reading = readVenueDrinkPrices(text ?? "", "text");
  expect(pageStatesADrinksList(reading)).toBe(false);
  expect(reading.kept.map(({ priceGbp }) => priceGbp)).toEqual([6.8, 7.5]);
  expect(reading.kept.some((row) => row.drinkLabel?.includes("Kernel"))).toBe(false);
});

it.each(["(1/3 pint)", "(2/3)"])("withholds a wrapped PDF serving %s", async (serving) => {
  const text = await readPdfText(pdfStating(["Guinness £4.50", serving, "Madri £6.40 /pint"]));
  expect(text?.split("\n").map((line) => line.trim())).toContain(serving);
  expect(readVenueDrinkPrices(text ?? "").kept).toEqual([]);
});

it("holds every PDF price on the line beside a qualifier", async () => {
  const text = await readPdfText(pdfStating(["Guinness £6.20 /pint; Madri pint £6.40", "(1/3 pint)"]));
  expect(readVenueDrinkPrices(text ?? "").kept).toEqual([]);
});

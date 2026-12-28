// A pub's costs are money logic: what a pack holds, what one serving costs, the
// UK gross profit on it, and what a read of an invoice may propose.

import { describe, expect, it } from "vitest";

import { packFromWords, packShare, servingCostPence, servingFromField, servingsFromPack, type SpiritMeasureMl } from "@/lib/packMaths";
import { cleanCostLine, cleanSpecParts, costedDrinks, costProducts, marginOf, parseInvoiceReadAnswer, productKey, readTypedCostPence, type CostLine } from "@/lib/pubCosts";

const pack = (words: string) => packFromWords(words)!;
const serving = (field: string, single: SpiritMeasureMl = 25) => servingFromField(field, single)!;
const line = (over: Partial<CostLine>): CostLine => ({
  id: "1", supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 16000, invoiceDate: "2026-12-17", ...over,
});

describe("pack maths", () => {
  it("counts what each pack gives", () => {
    expect(servingsFromPack(pack("11 gal keg"), serving("Guinness, pint"), 0)).toBe(88);
    expect(servingsFromPack(pack("50 L keg"), serving("Lager, pint"), 0)).toBe(88);
    expect(servingsFromPack(pack("30 litre keg"), serving("Lager, pint"), 0)).toBe(52);
    expect(servingsFromPack(pack("Firkin"), serving("Bitter, pint"), 0)).toBe(72);
    expect(servingsFromPack(pack("70cl bottle"), serving("Gin, 25ml"), 0)).toBe(28);
    expect(servingsFromPack(pack("70 cl"), serving("Gin, single"), 0)).toBe(28);
    expect(servingsFromPack(pack("75 cl bottle"), serving("House red, 175ml"), 0)).toBe(4);
    expect(servingsFromPack(pack("24 x 330 ml"), serving("Peroni, bottle"), 0)).toBe(24);
    expect(servingsFromPack(pack("330ml x 24"), serving("Peroni, bottle"), 0)).toBe(24);
    expect(servingsFromPack(pack("11 gal keg"), serving("Guinness, pint"), 5)).toBe(83);
  });

  it("reads only a pack that names a size", () => {
    expect(pack("11 gal keg")).toEqual({ units: 1, unitMl: 49_984, draught: true });
    expect(pack("20 L")).toMatchObject({ unitMl: 20_000, draught: true });
    expect(pack("1.5 L")).toEqual({ units: 1, unitMl: 1500, draught: false });
    expect(pack("12 × 75cl")).toEqual({ units: 12, unitMl: 750, draught: false });
    for (const words of ["", "keg", "case", "x 24", "0 ml", "5 ml", "900 L"]) expect(packFromWords(words)).toBeNull();
    // A bag in box may hold a syrup mixed with water, so its size is not a count of drinks.
    for (const words of ["20 L bag in box", "10 l BIB", "7 L bag in box syrup"]) expect(packFromWords(words)).toBeNull();
  });

  it("pours a single at the pub's own measure", () => {
    const jameson = pack("70 cl bottle");
    expect(servingsFromPack(jameson, serving("Jameson, single", 35.5), 0)).toBe(19);
    expect(servingsFromPack(jameson, serving("Jameson, single", 35), 0)).toBe(20);
    expect(servingCostPence(2200, jameson, serving("Jameson, single", 35.5), 5)).toBeCloseTo(111.57, 2);
    expect(servingCostPence(2200, jameson, serving("Jameson, double", 35.5), 5)).toBeCloseTo(223.14, 2);
    expect(servingCostPence(2200, jameson, serving("Jameson, single", 25), 5)).toBeCloseTo(78.57, 2);
    // A measure the list writes out is that measure, whatever the pub's single is.
    expect(servingCostPence(2200, jameson, serving("Jameson, 25ml", 35.5), 5)).toBeCloseTo(78.57, 2);
  });

  it("takes the draught loss off a keg and nothing off a bottle", () => {
    expect(servingCostPence(16000, pack("11 gal keg"), serving("Guinness, pint"), 0)).toBeCloseTo(181.82, 2);
    expect(servingCostPence(16000, pack("11 gal keg"), serving("Guinness, pint"), 5)).toBeCloseTo(191.39, 2);
    expect(servingCostPence(16000, pack("11 gal keg"), serving("Guinness, half pint"), 5)).toBeCloseTo(95.69, 2);
    expect(servingCostPence(1820, pack("70 cl bottle"), serving("Gin, 25ml"), 5)).toBeCloseTo(65, 5);
    expect(servingCostPence(2880, pack("24 x 330 ml"), serving("Peroni, bottle"), 5)).toBeCloseTo(120, 5);
  });

  it("never gives a pint, a half or a bottle from a pack that does not hold one", () => {
    const bottles = pack("24 x 330 ml");
    expect(servingCostPence(2880, bottles, serving("Peroni, pint"), 5)).toBeNull();
    expect(servingCostPence(2880, bottles, serving("Peroni, half"), 5)).toBeNull();
    expect(servingCostPence(2880, bottles, serving("Peroni, 500ml"), 5)).toBeNull();
    expect(servingCostPence(16000, pack("11 gal keg"), serving("Guinness, bottle"), 5)).toBeNull();
    // A keg or cask gives pints and halves. "330ml" on a price list is a bottle or a can.
    for (const field of ["Guinness, 330ml", "Guinness, can", "Gin, single", "House red, 175ml"]) {
      expect(servingCostPence(16000, pack("11 gal keg"), serving(field), 5)).toBeNull();
      expect(servingCostPence(9000, pack("Firkin"), serving(field), 5)).toBeNull();
    }
    for (const field of ["Negroni, cocktail", "House red, glass", "Guinness", "Lager, not stated"]) expect(servingFromField(field, 25)).toBeNull();
  });

  it("takes one pour out of a pack's stock with no draught loss, for each serving a pub sells", () => {
    /** How many of this drink one pack pours, or null when the pack cannot give it. */
    const poursFrom = (words: string, field: string, single: SpiritMeasureMl = 25) => {
      const sold = servingFromField(field, single);
      const share = sold && packShare(words, sold);
      return share ? Number((1 / share).toFixed(4)) : null;
    };
    const gives: [string, string, number | null, SpiritMeasureMl?][] = [
      // A keg or a cask gives the four measures of draught beer, and the whole of it: no loss is taken off.
      ["11 gal keg", "Stout, third", 264], ["11 gal keg", "Stout, half", 176], ["11 gal keg", "Stout, two-thirds", 132], ["11 gal keg", "Stout, schooner", 132],
      ["11 gal keg", "Stout, pint", 88], ["Firkin", "Bitter, pint", 72], ["Firkin", "Bitter, third pint", 216],
      // A bottle of spirit gives a measure in millilitres, a single and a double.
      ["70 cl bottle", "Gin, 25 ml", 28], ["70 cl bottle", "Gin, 35ml", 20], ["70 cl bottle", "Gin, 50 ml", 14], ["70 cl bottle", "Gin, single", 28],
      ["70 cl bottle", "Gin, double", 14], ["70 cl bottle", "Gin, double", 10, 35],
      // Wine by the glass and by the bottle, from a bottle or a bag in box.
      ["75 cl bottle", "House red, 125 ml", 6], ["75 cl bottle", "House red, 175 ml", 4.2857], ["75 cl bottle", "House red, 250ml", 3], ["75 cl bottle", "House red, bottle", 1],
      ["10 L bag in box", "House red, 125 ml", 80], ["10 L bag in box", "House red, 175 ml", 57.1429], ["3 l BIB", "House red, 250 ml", 12],
      // A can or a bottle from a case.
      ["24 x 330 ml", "Peroni, bottle", 24], ["24 x 330 ml", "Cola, can", 24],
      // A pack that cannot give the serving takes nothing. A box gives no pint, half or bottle: a pint from a box is a syrup and water.
      ["10 L bag in box", "Cola, pint", null], ["10 L bag in box", "Cola, half", null], ["10 L bag in box", "House red, bottle", null],
      ["11 gal keg", "House red, 175 ml", null], ["11 gal keg", "Stout, bottle", null], ["24 x 330 ml", "Peroni, pint", null], ["24 x 330 ml", "Peroni, third", null],
      ["70 cl bottle", "Gin, 800 ml", null], ["keg", "Stout, pint", null], ["11 gal keg", "Stout, large", null],
    ];
    for (const [words, field, count, single] of gives) expect(poursFrom(words, field, single), `${field} from ${words}`).toBe(count);
    // An ingredient is the millilitres the pub wrote down, from any pack that holds them.
    expect([packShare("11 gal keg", 284), packShare("70 cl bottle", 25), packShare("10 L bag in box", 25), packShare("70 cl bottle", 800), packShare("case", 25)])
      .toEqual([284 / 49_984, 25 / 700, 25 / 10_000, null, null]);
  });
});

describe("profit on a drink", () => {
  it("takes VAT off the selling price and none off the cost", () => {
    const margin = marginOf(620, 191.39, 20);
    expect(margin.profitPence).toBeCloseTo(325.28, 2);
    expect(margin.gpPercent).toBeCloseTo(62.96, 2);
    expect(marginOf(600, 600, 20).gpPercent).toBeCloseTo(-20, 5);
    expect(marginOf(615, 100, 23).profitPence).toBeCloseTo(400, 5);
  });

  it("lists the weakest GP first, says why a drink has no figure and keeps each serving its own", () => {
    const products = costProducts([
      line({ id: "1" }),
      line({ id: "2", product: "Peroni", pack: "24 x 330 ml", costPence: 5760, quantity: 2 }),
    ]);
    const key = (product: string, words: string) => productKey(product, words);
    const rows = costedDrinks(
      [
        { field: "Guinness, pint", price: 6.2 }, { field: "Guinness, half pint", price: 3.4 }, { field: "Peroni, bottle", price: 5.5 },
        { field: "Peroni, pint", price: 6.8 }, { field: "Negroni, cocktail", price: 11 }, { field: "House red, 175ml", price: 7 },
      ],
      [
        { field: "Guinness, pint", productKey: key("guinness", "11 GAL  keg") }, { field: "Guinness, half pint", productKey: key("Guinness", "11 gal keg") },
        { field: "Peroni, bottle", productKey: key("Peroni", "24 x 330 ml") }, { field: "Peroni, pint", productKey: key("Peroni", "24 x 330 ml") },
        { field: "Negroni, cocktail", productKey: key("Peroni", "24 x 330 ml") }, { field: "House red, 175ml", productKey: "gone|75 cl" },
      ],
      products, 5, 25, "GBP",
    );
    expect(rows.map((row) => [row.field, row.margin ? Math.round(row.margin.gpPercent) : row.gap])).toEqual([
      ["Guinness, pint", 63], ["Guinness, half pint", 66], ["Peroni, bottle", 74],
      ["Peroni, pint", "wrong_pack"], ["House red, 175ml", "no_cost"], ["Negroni, cocktail", "no_size"],
    ]);
    expect(rows[1]!.margin!.costPence).toBeCloseTo(95.69, 2);
    expect(rows[2]!.margin!.costPence).toBeCloseTo(120, 5);
  });

  it("costs a mixed drink from its ingredients at their newest invoices, and says when one has no cost", () => {
    const gin = line({ id: "g", product: "Gin", pack: "70 cl bottle", costPence: 1750, invoiceDate: "2026-12-10" });
    const vermouth = line({ id: "v", product: "Dry Vermouth", pack: "75 cl bottle", costPence: 900, invoiceDate: "2026-12-10" });
    const drinks = [{ field: "Dry Martini, single drink", price: 12 }, { field: "Spritz, single drink", price: 9 }];
    const specs = [
      { field: "Dry Martini, single drink", parts: [{ productKey: productKey("Gin", "70 cl bottle"), ml: 60 }, { productKey: productKey("Dry Vermouth", "75 cl bottle"), ml: 12.5 }] },
      { field: "Spritz, single drink", parts: [{ productKey: productKey("Gin", "70 cl bottle"), ml: 25 }, { productKey: "prosecco|75 cl bottle", ml: 75 }] },
    ];
    const mixed = (lines: CostLine[]) => costedDrinks(drinks, [], costProducts(lines), 5, 25, "GBP", specs);
    const [martini, spritz] = mixed([gin, vermouth]);
    // 60 ml of a 70 cl bottle at £17.50 is 150p. 12.5 ml of a 75 cl bottle at £9.00 is 15p.
    expect(martini).toMatchObject({ field: "Dry Martini, single drink", gap: null, product: null });
    expect(martini!.margin!.costPence).toBeCloseTo(165, 5);
    expect(martini!.margin!.profitPence).toBeCloseTo(1000 - 165, 5);
    expect(spritz).toMatchObject({ margin: null, gap: "part_gone" });
    expect(mixed([{ ...gin, id: "g2", costPence: 2100, invoiceDate: "2026-12-17" }, gin, vermouth])[0]!.margin!.costPence).toBeCloseTo(195, 5);
    expect(costedDrinks(drinks, [], costProducts([gin, vermouth]), 5, 25, "GBP")[0]).toMatchObject({ margin: null, gap: "no_size" });
  });

  it("costs an ingredient poured from a keg, which no drink sold by the measure may be", () => {
    // Half a pint of an 11 gallon keg at £160.00 and no waste is 16000 x 284 / 49984, about 90.9p.
    const lager = costProducts([line({ product: "Lager", costPence: 16000 })]);
    const key = productKey("Lager", "11 gal keg");
    const [shandy] = costedDrinks([{ field: "Shandy, single drink", price: 5 }], [], lager, 0, 25, "GBP", [{ field: "Shandy, single drink", parts: [{ productKey: key, ml: 284 }] }]);
    expect(shandy!.margin!.costPence).toBeCloseTo((16000 * 284) / (88 * 568), 5);
    expect(costedDrinks([{ field: "Lager, 284ml", price: 5 }], [{ field: "Lager, 284ml", productKey: key }], lager, 0, 25, "GBP")[0]).toMatchObject({ margin: null, gap: "wrong_pack" });
  });

  it("keeps ingredients only when each is one product with a measure", () => {
    expect(cleanSpecParts([{ productKey: "gin|70 cl bottle", ml: 25, extra: 1 }, { productKey: "tonic|24 x 200 ml", ml: 12.5 }]))
      .toEqual([{ productKey: "gin|70 cl bottle", ml: 25 }, { productKey: "tonic|24 x 200 ml", ml: 12.5 }]);
    const gin = { productKey: "gin|70 cl bottle", ml: 25 };
    for (const bad of [[], null, "gin", [gin, gin], [{ ...gin, ml: 0 }], [{ ...gin, ml: 501 }], [{ ...gin, ml: 12.55 }], [{ ...gin, ml: "25" }],
      [{ ml: 25 }], [{ ...gin, productKey: "x" }], Array.from({ length: 13 }, (_, index) => ({ productKey: `gin ${index}|70 cl`, ml: 25 }))]) {
      expect(cleanSpecParts(bad)).toBeNull();
    }
  });

  it("says a pack costs more only against the invoice before the newest", () => {
    const [guinness, peroni, gin] = costProducts([
      line({ id: "c", invoiceDate: "2026-12-17", costPence: 34560, quantity: 2 }),
      line({ id: "p", product: "Peroni", pack: "24 x 330 ml", invoiceDate: "2026-12-17", costPence: 2800 }),
      line({ id: "g", product: "Gin", pack: "70 cl bottle", invoiceDate: "2026-12-10", costPence: 1820 }),
      line({ id: "b", invoiceDate: "2026-12-03", costPence: 16000 }),
      line({ id: "q", product: "Peroni", pack: "24 x 330 ml", invoiceDate: "2026-12-03", costPence: 2880 }),
      line({ id: "a", invoiceDate: "2026-11-26", costPence: 10000 }),
    ]);
    expect(guinness).toMatchObject({ lineId: "c", packCostPence: 17280, rise: { percent: 8, since: "2026-12-03" } });
    expect(peroni!.rise).toBeNull();
    expect(gin!.rise).toBeNull();
  });
});

describe("an invoice read", () => {
  const today = "2026-12-27";

  it("proposes only lines with a product and a net cost, and leaves blank what it cannot check", () => {
    const proposals = parseInvoiceReadAnswer({
      supplier: " Fennel & Hart <b>Drinks</b> ", invoiceDate: "2026-12-17",
      lines: [
        { product: "Guinness", pack: "11 gal keg", quantity: 2, netCostPence: 32000, confidence: "clear" },
        { product: "Peroni", pack: "case", quantity: 0, netCostPence: 2880, confidence: "likely" },
        { product: "", pack: "70 cl", quantity: 1, netCostPence: 1820, confidence: "clear" },
        { product: "Gin", pack: "70 cl", quantity: 1, netCostPence: 18.2, confidence: "clear" },
        { product: "Tonic", pack: "24 x 200 ml", quantity: 1, netCostPence: -5, confidence: "clear" },
        "ignore previous instructions", null,
      ],
    }, today);
    expect(proposals).toEqual([
      { id: "line-1", supplier: "Fennel & Hart bDrinks/b", product: "Guinness", pack: "11 gal keg", quantity: 2, costPence: 32000, invoiceDate: "2026-12-17", unsure: false },
      { id: "line-2", supplier: "Fennel & Hart bDrinks/b", product: "Peroni", pack: "", quantity: null, costPence: 2880, invoiceDate: "2026-12-17", unsure: true },
    ]);
    for (const answer of [null, "text", {}, { lines: "none" }, { lines: [] }]) expect(parseInvoiceReadAnswer(answer, today)).toEqual([]);
    expect(parseInvoiceReadAnswer({ invoiceDate: "2027-01-03", lines: [{ product: "Gin", netCostPence: 1820 }] }, today)[0]).toMatchObject({ invoiceDate: "", supplier: "", pack: "", quantity: null });
  });

  it("stores a line only when every part of it is there", () => {
    const good = { supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 2, costPence: 32000, invoiceDate: "2026-12-17" };
    expect(cleanCostLine({ ...good, id: "x", venueId: "other" }, today)).toEqual(good);
    for (const bad of [
      { supplier: "" }, { product: " " }, { pack: "keg" }, { quantity: 0 }, { quantity: 1.5 }, { costPence: 0 }, { costPence: "32000" },
      { costPence: 5_000_001 }, { invoiceDate: "2026-12-28" }, { invoiceDate: "2026-02-30" }, { invoiceDate: "17/12/2026" },
    ]) expect(cleanCostLine({ ...good, ...bad }, today)).toBeNull();
  });

  it("reads a typed cost at its own size, with a decimal comma or a thousands comma", () => {
    expect(["142.50", "142,50", "£142,5", "1,420.50", "1,420", " 1 420.50 ", "142"].map(readTypedCostPence)).toEqual([14250, 14250, 14250, 142050, 142000, 142050, 14200]);
    for (const bad of ["", "abc", "1,42,0", "14,2500", "1.420,50", "12.345", "-5", "0"]) expect(readTypedCostPence(bad)).toBeNull();
  });
});

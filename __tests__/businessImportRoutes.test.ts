// A pub brings its sheet in and takes its lists out: only its verified operator
// may, a preview writes nothing, a confirm writes through the stock and cost
// stores, and a file it takes out goes back in as the same list.

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));

import { POST as typeCosts } from "@/app/api/business/costs/route";
import { GET } from "@/app/api/business/export/route";
import { maxDuration, POST } from "@/app/api/business/import/route";
import { importCostSheet } from "@/lib/businessImport.server";
import * as supabase from "@/lib/supabase";
import { londonDayKey } from "@/lib/londonHour";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, stockPreview } from "@/lib/pubImport";
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { pubTabsStore } from "@/lib/pubTabsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const STOCK_SHEET = [
  "Item\tSupplier\tCase size\tPar\tIn stock\tRegular",
  "Guinness\tFennel & Hart\t11 gal keg\t2\t1.5\tDave Smith",
  "Gordon's gin\tMatthew Clark\t70 cl bottle\t6\t\tSue Jones",
  "Peroni\tMatthew Clark\t24 x 330 ml\tlots\t3\t",
].join("\r\n");
async function verify(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(filed.id, "verified", filed.createdAt);
}
const bring = (body: Record<string, unknown>) =>
  POST(new Request("https://pubmaxxing.com/api/business/import", { method: "POST", body: JSON.stringify(body) }));
const take = (venueId: string, sheet?: string) =>
  GET(new Request(`https://pubmaxxing.com/api/business/export?venueId=${venueId}${sheet ? `&sheet=${sheet}` : ""}`));
const stockRows = (lines: readonly Record<string, unknown>[]) =>
  lines.map(({ name, supplier, pack, parTenths, countTenths, tied }) => ({ name, supplier, pack, parTenths, countTenths, tied }));
/** What a list holds now, which is what a file carries to another list. */
const heldNow = (lines: readonly Record<string, unknown>[]) =>
  lines.map(({ name, supplier, pack, parTenths, onHandTenths, tied }) => ({ name, supplier, pack, parTenths, onHandTenths, tied }));

beforeEach(async () => {
  state.caller = null;
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubCosts();
  __resetPubStock();
  await verify("alice", PUB);
  await verify("bob", RIVAL);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a pub's sheet, in and out", () => {
  it("answers everyone but the pub's operator alike, and writes and gives a rival nothing", async () => {
    state.caller = "alice";
    expect((await bring({ venueId: PUB, kind: "stock", text: STOCK_SHEET, confirm: true })).status).toBe(201);
    const attempts = (venueId: string) => [
      () => bring({ venueId, kind: "stock", text: STOCK_SHEET }), () => bring({ venueId, kind: "stock", text: STOCK_SHEET, confirm: true }),
      () => take(venueId), () => take(venueId, "stock"), () => take(venueId, "costs"),
    ];
    state.caller = null;
    for (const attempt of attempts(PUB)) expect((await attempt()).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) {
      for (const attempt of attempts(venueId)) {
        const response = await attempt();
        expect(response.status).toBe(403);
        expect(await response.text()).not.toContain("Guinness");
      }
    }
    expect((await pubCostsStore().read(PUB)).lines).toEqual([]);
    expect((await (await take(RIVAL, "stock")).text()).trim().split("\r\n")).toHaveLength(1);
  });

  it("previews without writing, then writes the rows that read through the stock store, once", async () => {
    state.caller = "alice";
    const preview = await bring({ venueId: PUB, kind: "stock", text: STOCK_SHEET });
    expect(preview.status).toBe(200);
    const read = await preview.json();
    expect(read).toMatchObject({ kind: "stock", saved: null, missing: [], mapping: { name: 0, supplier: 1, pack: 2, par: 3, count: 4, tied: null } });
    expect(read.lines.map((line: { name: string }) => line.name)).toEqual(["Guinness", "Gordon's gin"]);
    expect(read.problems).toEqual([{ row: 4, name: "Peroni", reason: '"lots" is not a par. Write packs like 2 or 2.5.' }]);
    expect(read.list).toEqual({ fresh: 2, held: 0, counts: 0, fits: 2 });
    expect(await pubStockStore().read(PUB)).toEqual([]);

    const confirmed = await bring({ venueId: PUB, kind: "stock", text: STOCK_SHEET, confirm: true });
    expect(confirmed.status).toBe(201);
    expect((await confirmed.json()).saved).toEqual({ added: 2, alreadyThere: 0, refused: 1, unfinished: false });
    const held = await pubStockStore().read(PUB);
    expect(stockRows(held)).toEqual([
      { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, countTenths: 15, tied: false },
      { name: "Gordon's gin", supplier: "Matthew Clark", pack: "70 cl bottle", parTenths: 60, countTenths: null, tied: false },
    ]);
    // No column without a field is kept.
    expect(JSON.stringify(held)).not.toMatch(/Dave|Sue/);

    // The same sheet again adds nothing and changes no count a person made since.
    await pubStockStore().count(PUB, "alice", held[0]!.id, stockLineKey(held[0]!.name, held[0]!.pack), 5);
    // A line never counted that has had a delivery is not a line nothing has happened to.
    await pubStockStore().add(PUB, "alice", [{ name: "Tonic", supplier: "Matthew Clark", pack: "24 x 200 ml", parTenths: 20, tied: false }]);
    const tonic = (await pubStockStore().read(PUB)).find((line) => line.name === "Tonic")!;
    await pubStockStore().move(PUB, "alice", [{ lineKey: stockLineKey("Tonic", "24 x 200 ml"), lineId: tonic.id, kind: "delivery", tenths: 30, key: "tonic-drop-0001" }]);
    const changed = `${STOCK_SHEET.replace("\t1.5\t", "\t9\t").replace("6\t\t", "6\t4\t")}\r\nTonic\tMatthew Clark\t24 x 200 ml\t2\t7\t\r\nMadri\tMolson Coors\t11 gal keg\t\t2\t`;
    // The preview says which lines the pub holds, and which of them take the sheet's count, before anything is written.
    const marked = await (await bring({ venueId: PUB, kind: "stock", text: changed })).json();
    expect(marked.lines.map((line: Record<string, unknown>) => [line.name, line.onList, line.countLands, line.parTyped])).toEqual([
      ["Guinness", true, false, true], ["Gordon's gin", true, true, true], ["Tonic", true, false, true], ["Madri", false, true, false],
    ]);
    expect(marked.list).toEqual({ fresh: 1, held: 3, counts: 1, fits: 1 });
    expect(await pubStockStore().read(PUB)).toHaveLength(3);
    const again = await bring({ venueId: PUB, kind: "stock", text: changed.replace(/\r\nMadri.*$/, ""), confirm: true });
    expect((await again.json()).saved).toEqual({ added: 0, alreadyThere: 3, refused: 1, unfinished: false });
    const now = await pubStockStore().read(PUB);
    expect(now.map((line) => [line.name, line.countTenths])).toEqual([["Guinness", 5], ["Gordon's gin", 40], ["Tonic", null]]);
    // The sheet's count is a move on the record, like a count made on the screen.
    expect((await pubStockStore().moves(now[1]!.id, 10)).map((move) => `${move.kind}:${move.tenths}`)).toEqual(["count:40"]);
    expect((await pubStockStore().moves(tonic.id, 10)).map((move) => move.kind)).toEqual(["delivery"]);
    // A rival's own list is its own.
    expect(await pubStockStore().read(RIVAL)).toEqual([]);
  });

  it("counts what each confirm added itself, and says so when the lines are saved and the rest did not finish", async () => {
    state.caller = "alice";
    const both = await Promise.all([0, 1].map(async () => (await (await bring({ venueId: PUB, kind: "stock", text: STOCK_SHEET, confirm: true })).json()).saved));
    expect(both.map((saved) => saved.added).sort()).toEqual([0, 2]);
    expect(both.map((saved) => saved.alreadyThere).sort()).toEqual([0, 2]);

    __resetPubStock();
    const store = pubStockStore();
    const read = store.read.bind(store);
    let reads = 0;
    vi.spyOn(store, "read").mockImplementation(async (venueId) => {
      reads += 1;
      if (reads > 1) throw new Error("connection reset");
      return read(venueId);
    });
    const cut = await bring({ venueId: PUB, kind: "stock", text: STOCK_SHEET, confirm: true });
    expect(cut.status).toBe(201);
    expect((await cut.json()).saved).toEqual({ added: 2, alreadyThere: 0, refused: 1, unfinished: true });
    vi.restoreAllMocks();
    expect(await pubStockStore().read(PUB)).toHaveLength(2);
  });

  it("reports a refused first count when stock moves while the sheet saves", async () => {
    state.caller = "alice";
    const store = pubStockStore();
    const count = store.count.bind(store);
    vi.spyOn(store, "count").mockImplementation(async (...args) => {
      const [, , lineId, lineKey] = args;
      await store.move(PUB, "alice", [{ lineId, lineKey, kind: "delivery", tenths: 10, key: "delivery-1" }]);
      return count(...args);
    });
    const response = await bring({ venueId: PUB, kind: "stock", text: "Item,Supplier,Pack,Count\nAle,Booker,keg,5", confirm: true });
    expect(await response.json()).toMatchObject({
      lines: [{ countLands: false }], saved: { added: 1, unfinished: true },
    });
    expect(await store.read(PUB)).toMatchObject([{ countTenths: null }]);
  });

  it("does not add a row that had no room in the preview when another operator frees space", async () => {
    state.caller = "alice";
    const store = pubStockStore();
    await store.add(PUB, "alice", Array.from({ length: STOCK_LINES_MAX - 1 }, (_, i) =>
      ({ name: `Beer ${i}`, supplier: "North", pack: "keg", parTenths: 10, tied: false })));
    const sheet = { venueId: PUB, kind: "stock", text: "Item,Supplier,Pack\nAle,North,keg\nPorter,North,keg" };
    const preview = await (await bring(sheet)).json();
    expect(preview.list.fits).toBe(1);
    await store.remove(PUB, (await store.read(PUB))[0]!.id);
    const response = await bring({ ...sheet, confirm: true, preview: stockPreview(preview) });
    expect(response.status).toBe(409);
    expect(await store.read(PUB)).toHaveLength(STOCK_LINES_MAX - 2);
    const updated = await (await bring(sheet)).json();
    const confirmed = await bring({ ...sheet, confirm: true, preview: stockPreview(updated) });
    expect((await confirmed.json()).saved.added).toBe(2);
  });

  it("refuses the rows past the list's limit and says so, and refuses a sheet that is too long before it reads it", async () => {
    state.caller = "alice";
    const row = (at: number) => `Ale ${at}\tFennel & Hart\tfirkin`;
    const long = ["Item\tSupplier\tPack", ...Array.from({ length: STOCK_LINES_MAX + 2 }, (_, at) => row(at))].join("\n");
    const saved = await (await bring({ venueId: PUB, kind: "stock", text: long, confirm: true })).json();
    expect(saved.saved).toEqual({ added: STOCK_LINES_MAX, alreadyThere: 0, refused: 2, unfinished: false });
    expect(saved.problems).toEqual([STOCK_LINES_MAX + 2, STOCK_LINES_MAX + 3].map((at) => ({ row: at, name: `Ale ${at - 2}`, reason: "A list holds 150 lines. Remove one first." })));
    expect(await pubStockStore().read(PUB)).toHaveLength(STOCK_LINES_MAX);

    const tooMany = ["Item\tSupplier\tPack", ...Array.from({ length: IMPORT_ROWS_MAX + 1 }, (_, at) => row(at))].join("\n");
    // 400 rows are inside the row limit. The text is not, and the answer says which limit it is.
    const tooLong = ["Item\tSupplier\tPack", ...Array.from({ length: 400 }, (_, at) => `${row(at)}\t${"x".repeat(580)}`)].join("\n");
    expect(tooLong.length).toBeGreaterThan(IMPORT_TEXT_MAX);
    for (const [text, line] of [
      [tooMany, `Bring in up to ${IMPORT_ROWS_MAX} rows at a time.`],
      [tooLong, "That sheet is too big to read at once. Bring it in a part at a time."],
      ["x".repeat(4 * IMPORT_TEXT_MAX), "That sheet is too big to read at once. Bring it in a part at a time."],
    ] as const) {
      const refused = await bring({ venueId: PUB, kind: "stock", text, confirm: true });
      expect(refused.status).toBe(413);
      expect((await refused.json()).error).toBe(line);
    }
    for (const body of [{ kind: "prices", text: STOCK_SHEET }, { text: STOCK_SHEET }, { kind: "stock", text: " " }, { kind: "stock", text: "Item\tSupplier\tPack", confirm: true }]) {
      expect((await bring({ venueId: PUB, ...body })).status).toBe(400);
    }
  });

  it("says that a picture or a workbook is not a sheet it can read", async () => {
    state.caller = "alice";
    for (const text of ["\u2030PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR\u0000\u0000\u0002", "PK\u0003\u0004\u0014\u0000\u0006\u0000xl/workbook.xml", "I\u0000t\u0000e\u0000m\u0000,\u0000P\u0000a\u0000c\u0000k\u0000"]) {
      const refused = await bring({ venueId: PUB, kind: "stock", text });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "NOT_A_SHEET", error: "That file is not a sheet we can read. Save it as CSV, or copy the cells and paste them here." });
    }
  });

  it("gives each list as a file that goes back in as the same list", async () => {
    state.caller = "alice";
    await bring({ venueId: PUB, kind: "stock", text: `${STOCK_SHEET}\r\n=cmd|' /C calc'!A0\t@Fennel\t+1 crate\t1\t2\t`, confirm: true });
    // Lines typed on the stock form, which takes any words: a pack that is a number, names that start with an apostrophe or a quote, and a comma in a cell.
    await pubStockStore().add(PUB, "alice", [
      { name: "Limes", supplier: "Brakes", pack: "12", parTenths: 10, tied: false },
      { name: "'=apostrophe", supplier: "'Fennel", pack: "-1 crate", parTenths: 25, tied: true },
      { name: '"Old Hen" bitter, 4.2%', supplier: "Greene King; Bury", pack: '9 gal "firkin"', parTenths: 10, tied: false },
      { name: "Item", supplier: "Supplier", pack: "Pack", parTenths: 10, tied: false },
    ]);
    await pubCostsStore().addLines(PUB, "alice", [{ supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 2, costPence: 28500, invoiceDate: "2026-12-01" }]);
    expect(await (await take(PUB)).json()).toEqual({
      sheets: [{ name: "stock", title: "Stock list" }, { name: "costs", title: "Supplier costs" }, { name: "history", title: "Stock history" }],
    });
    expect((await take(PUB, "sales")).status).toBe(400);
    // Since its count of 1.5, Guinness took a delivery of 2 from an order and lost 0.3. It was then counted at 3 and sold a part of a pack.
    const guinness = (await pubStockStore().read(PUB)).find((line) => line.name === "Guinness")!;
    const move = { lineKey: stockLineKey("Guinness", "11 gal keg"), lineId: guinness.id };
    const order = "0b0f6a52-7a56-4d0c-9a2f-3d6b8f0c1a11";
    await pubStockStore().move(PUB, "alice", [
      { ...move, kind: "delivery", tenths: 20, key: `order:${order}`, orderId: order, note: "Tuesday drop" },
      { ...move, kind: "waste", tenths: -3, key: "waste-guinness-0001" },
    ]);
    await pubStockStore().count(PUB, "alice", guinness.id, move.lineKey, 30);
    await pubStockStore().move(PUB, "alice", [{ ...move, kind: "sale", tenths: -0.568, key: "tab:t1:l1" }]);

    const file = await take(PUB, "stock");
    expect(file.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="pubmaxx-stock.csv"');
    expect(file.headers.get("cache-control")).toBe("no-store");
    const stock = await file.text();
    for (const line of stock.split("\r\n")) expect(line).not.toMatch(/(^|,)"?[=+\-@]/);
    expect(stock).toContain("''=apostrophe,'Fennel,'-1 crate,2.5,,,,Yes\r\n");
    expect(stock).toContain('"""Old Hen"" bitter, 4.2%","Greene King; Bury","9 gal ""firkin""",1,,,,No\r\n');
    // What the pub holds now, then its last count and the day of that count.
    const today = londonDayKey(Date.now());
    expect(stock.split("\r\n").filter((line) => /^(Item,Supplier,Pack,Par|Guinness|Gordon)/.test(line))).toEqual([
      "Item,Supplier,Pack,Par,In stock now,Last count,Counted on,Tied",
      `Guinness,Fennel & Hart,11 gal keg,2,2.9,3,${today},No`,
      "Gordon's gin,Matthew Clark,70 cl bottle,6,,,,No",
    ]);

    // Every change to a line, newest first, with no sign that a spreadsheet would read as a formula.
    const history = (await (await take(PUB, "history")).text()).trim().split("\r\n");
    expect(history[0]).toBe("When,Item,Supplier,Pack,Type,Counted,Added,Taken away,Order,Note");
    expect(history.slice(1).filter((line) => line.includes("Guinness")).map((line) => line.replace(/^[^,]+,/, ""))).toEqual([
      "Guinness,Fennel & Hart,11 gal keg,Sale,,,0.0568,,",
      "Guinness,Fennel & Hart,11 gal keg,Count,3,,,,",
      "Guinness,Fennel & Hart,11 gal keg,Waste,,,0.3,,",
      `Guinness,Fennel & Hart,11 gal keg,Delivery,,2,,${order},Tuesday drop`,
      "Guinness,Fennel & Hart,11 gal keg,Count,1.5,,,,",
    ]);
    expect(history[1]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2},/);

    // The pub's own cost lines leave as a file too.
    expect((await (await take(PUB, "costs")).text()).trim().split("\r\n")).toEqual([
      "Date,Supplier,Product,Pack,Quantity,Total ex VAT", "2026-12-01,Fennel & Hart,Guinness,11 gal keg,2,285.00",
    ]);

    // WHAT THE EXPORT WRITES, THE IMPORT READS BACK TO THE SAME LIST.
    state.caller = "bob";
    const back = await (await bring({ venueId: RIVAL, kind: "stock", text: stock, confirm: true })).json();
    expect(back).toMatchObject({ problems: [], missing: [], unread: ["Last count", "Counted on"] });
    // The second list holds what the first holds now. Its counts are dated the day they came in.
    expect(heldNow(await pubStockStore().read(RIVAL))).toEqual(heldNow(await pubStockStore().read(PUB)));
    expect(await pubStockStore().read(RIVAL)).toHaveLength(7);
    expect((await pubStockStore().read(RIVAL)).find((line) => line.name === "Guinness")).toMatchObject({ countTenths: 29, onHandTenths: 29 });
  });
});

describe("a pub's sheet of supplier costs", () => {
  // The headings say gross first and nothing true: no heading decides a column, a unit or VAT.
  const COSTS = [
    "Net,Supplier,Gross,Qty,Case price,Unit,Regular",
    "Guinness,11 gal keg,2,171.00,142.50,03/12/2026,Dave Smith",
    "Peroni,24 x 330ml,3,1.26,25.20,03/12/2026,Sue Jones",
    "Syrup,bag in box,1,48.00,40.00,03/12/2026,",
  ].join("\n");
  const ANSWERS = {
    separator: ",", skip: 1, columns: { product: 0, pack: 1, quantity: 2, cost: 3, date: 5, supplier: null, inPack: null },
    supplier: "Fennel & Hart", costFor: "unit", vat: "in", vatPercent: 20,
  };
  // 2 kegs at 171.00 with VAT in: 285.00. 3 cases of 24 at 1.26 a bottle with VAT in: 75.60.
  const SHOWN = { day: londonDayKey(Date.now()), lines: 2, pence: 36060 };
  const costs = (over: Record<string, unknown> = {}) => bring({ venueId: PUB, kind: "costs", text: COSTS, ...ANSWERS, key: "attempt-0001", shown: SHOWN, ...over });
  const held = async (venueId = PUB) => (await pubCostsStore().read(venueId)).lines.map(({ supplier, product, pack, quantity, costPence, invoiceDate }) => `${invoiceDate} ${supplier}: ${quantity} x ${product}, ${pack} = ${costPence}`);

  it("requires a new preview after midnight even when the new cost has the same total", async () => {
    state.caller = "alice";
    const response = await costs({ shown: { ...SHOWN, day: londonDayKey(Date.now() - 86_400_000) } });
    expect(response.status).toBe(409);
    expect(await held()).toEqual([]);
  });

  it.each(["attempt", "turn"])("refuses a cost import when the shared %s lock is unavailable", async (lock) => {
    const configured = vi.spyOn(supabase, "isSupabaseConfigured");
    const take = vi.spyOn(supabase, "checkRateLimitDurableDetailed");
    if (lock === "turn") configured.mockReturnValueOnce(false);
    configured.mockReturnValueOnce(true);
    take.mockResolvedValueOnce({ verdict: null, reason: "error" });
    const request = { ...ANSWERS, key: "attempt-lock", shown: SHOWN };
    await expect(importCostSheet(PUB, "alice", COSTS, request)).rejects.toThrow("reservation unavailable");
    expect(await held()).toEqual([]);
    expect(await importCostSheet(PUB, "alice", COSTS, request)).toMatchObject({ saved: { added: 2 } });
  });

  it("stores nothing without every answer, and names the one it lacks", async () => {
    state.caller = "alice";
    const { columns } = ANSWERS;
    for (const [over, line] of [
      [{ separator: undefined }, "Say how your sheet splits its cells: tab, comma or semicolon."],
      [{ skip: undefined }, "Say which row holds the first cost."],
      [{ columns: undefined }, "Say which column holds the product."],
      [{ columns: { ...columns, cost: undefined } }, "Say which column holds the cost."],
      [{ columns: { ...columns, date: undefined } }, "Say which column holds the date, or that your sheet has none."],
      [{ columns: { ...columns, date: null } }, "Give the date of these costs."],
      [{ supplier: undefined }, "Give the supplier of these costs."],
      [{ columns: { ...columns, pack: null } }, "Give the pack of these costs. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml."],
      [{ costFor: undefined }, "Say what the cost is for: one pack, one single bottle or can, or all the packs on the row."],
      [{ costFor: "row", columns: { ...columns, quantity: null } }, "Choose the column that says how many packs, or say the cost is for one pack."],
      // A figure with a comma reads two ways, so the request says which: 1,200.50 or 1.200,50.
      [{ text: COSTS.replace("171.00", '"171,00"') }, "Say how your sheet writes one thousand two hundred and a half: 1,200.50 or 1.200,50."],
      [{ vat: undefined }, "Say whether VAT is in these costs."],
      [{ vatPercent: undefined }, "Give the VAT rate: a number up to 30, such as 20."],
      [{ vatPercent: 31 }, "Give the VAT rate: a number up to 30, such as 20."],
      [{ key: undefined }, "Send a key for this attempt."],
      [{ shown: undefined }, "Send how many lines the screen showed, and their sum."],
    ] as const) {
      const refused = await costs(over);
      expect([refused.status, await refused.json()]).toEqual([400, expect.objectContaining({ code: "ANSWER_NEEDED", error: line })]);
    }
    // The stock answers of the same route are no answer here, and a heading is never one.
    expect((await bring({ venueId: PUB, kind: "costs", text: "Date,Supplier,Product,Pack,Qty,Net\n01/12/2026,Fennel & Hart,Guinness,11 gal keg,2,285.00", confirm: true })).status).toBe(400);
    expect(await held()).toEqual([]);
  });

  it("stores the lines the answers work out, once for an attempt, and never a name from another column", async () => {
    state.caller = "alice";
    // The screen showed other lines than the server works out: nothing is stored.
    const differs = await costs({ shown: { day: londonDayKey(Date.now()), lines: 2, pence: 43272 } });
    expect([differs.status, (await differs.json()).code]).toEqual([409, "IMPORT_CHANGED"]);
    expect(await held()).toEqual([]);

    const saved = await costs();
    expect(saved.status).toBe(201);
    expect(await saved.json()).toMatchObject({
      kind: "costs", rowCount: 3, saved: { added: 2, alreadyThere: 0, refused: 1, unfinished: false },
      problems: [{ row: 4, name: "Syrup", reason: '"bag in box" is not a pack we can cost. Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.' }],
    });
    const lines = ["2026-12-03 Fennel & Hart: 2 x Guinness, 11 gal keg = 28500", "2026-12-03 Fennel & Hart: 3 x Peroni, 24 x 330ml = 7560"];
    expect((await held()).sort()).toEqual(lines);
    expect(JSON.stringify(await pubCostsStore().read(PUB))).not.toMatch(/Dave|Sue/);

    // The same attempt sent again writes nothing: a double tap or a retry after a lost answer.
    const again = await costs();
    // The answer is true whether the first send stored its lines or died before it did.
    expect([again.status, await again.json()]).toEqual([409, expect.objectContaining({ code: "ATTEMPT_SEEN", error: "That sheet may already be in. Look at your costs before you bring it in again." })]);
    // The same sheet as a new attempt adds nothing the pub holds.
    expect((await (await costs({ key: "attempt-0002" })).json()).saved).toEqual({ added: 0, alreadyThere: 2, refused: 1, unfinished: false });
    expect((await held()).sort()).toEqual(lines);

    // Other answers are other figures, and the pub's to give: the net column, no VAT in it, for one pack.
    const net = await costs({ key: "attempt-0003", columns: { ...ANSWERS.columns, cost: 4 }, costFor: "pack", vat: "out", vatPercent: null, shown: { day: londonDayKey(Date.now()), lines: 2, pence: 36060 } });
    expect((await net.json()).saved).toMatchObject({ added: 0, alreadyThere: 2 });
  });

  it("gives the attempt back when the store fails, and answers everyone but the pub's operator alike", async () => {
    state.caller = "alice";
    const add = vi.spyOn(pubCostsStore(), "addLines").mockRejectedValueOnce(new Error("store down"));
    const failed = await costs();
    expect([failed.status, (await failed.json()).error]).toEqual([503, "That did not save. Try again."]);
    add.mockRestore();
    expect((await costs()).status).toBe(201);
    expect(await held()).toHaveLength(2);

    state.caller = null;
    expect((await costs({ key: "attempt-0004" })).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) expect((await costs({ venueId, key: "attempt-0005" })).status).toBe(403);
    expect(await held(RIVAL)).toEqual([]);
    expect(await held()).toHaveLength(2);
  });

  it("stores each line once when two sheets come in at the same moment with two keys", async () => {
    state.caller = "alice";
    const both = await Promise.all([costs({ key: "attempt-000a" }), costs({ key: "attempt-000b" })]);
    const answers = await Promise.all(both.map(async (response) => [response.status, (await response.json()).code ?? "saved"]));
    expect(answers.sort()).toEqual([[201, "saved"], [409, "IMPORT_BUSY"]]);
    expect(await held()).toHaveLength(2);
    // The one that waited keeps its key: it goes again and finds the lines there.
    const waited = both[0]!.status === 409 ? "attempt-000a" : "attempt-000b";
    expect((await (await costs({ key: waited })).json()).saved).toMatchObject({ added: 0, alreadyThere: 2 });
    expect(await held()).toHaveLength(2);
  });

  it("holds a pub's turn for as long as the route can run", async () => {
    state.caller = "alice";
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const store = pubCostsStore();
      const real = store.addLines.bind(store);
      const [started, slow] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      vi.spyOn(store, "addLines").mockImplementationOnce(async (...args) => {
        started.resolve();
        await slow.promise;
        return real(...args);
      });
      const first = costs({ key: "attempt-00s1" });
      await started.promise;
      // The write is still out at the last moment the route may run.
      vi.advanceTimersByTime(maxDuration * 1000);
      const second = await costs({ key: "attempt-00s2" });
      expect([second.status, (await second.json()).code]).toEqual([409, "IMPORT_BUSY"]);
      slow.resolve();
      expect((await first).status).toBe(201);
      expect(await held()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the same product from two suppliers as two costs, and leaves a typed cost as it was", async () => {
    state.caller = "alice";
    const SHEET = "Product,Pack,Cost,Supplier\nPeroni,24 x 330ml,25.20,Booker\nPeroni,24 x 330ml,25.20,Matthew Clark";
    const answers = { ...ANSWERS, columns: { product: 0, pack: 1, cost: 2, supplier: 3, quantity: null, date: null, inPack: null }, supplier: null, date: "2026-12-03", costFor: "pack", vat: "out", vatPercent: null };
    const two = (key: string) => bring({ venueId: PUB, kind: "costs", text: SHEET, ...answers, key, shown: { day: londonDayKey(Date.now()), lines: 2, pence: 5040 } });
    // The pub holds the line from Booker. The line from Matthew Clark is still a new cost.
    const first = await bring({ venueId: PUB, kind: "costs", text: SHEET.split("\n").slice(0, 2).join("\n"), ...answers, key: "attempt-0009", shown: { day: londonDayKey(Date.now()), lines: 1, pence: 2520 } });
    expect((await first.json()).saved).toMatchObject({ added: 1 });
    expect((await (await two("attempt-0006")).json()).saved).toMatchObject({ added: 1, alreadyThere: 1 });
    expect((await (await two("attempt-0007")).json()).saved).toMatchObject({ added: 0, alreadyThere: 2 });
    expect((await held()).sort()).toEqual(["2026-12-03 Booker: 1 x Peroni, 24 x 330ml = 2520", "2026-12-03 Matthew Clark: 1 x Peroni, 24 x 330ml = 2520"]);
    // The typed form and the invoice photo go through the costs route. There the supplier is no part of a line, as on main.
    const typed = await typeCosts(new Request("https://pubmaxxing.com/api/business/costs", { method: "POST", body: JSON.stringify({
      venueId: PUB, lines: [{ supplier: "Bidfood", product: "Peroni", pack: "24 x 330ml", quantity: 1, costPence: 2520, invoiceDate: "2026-12-03" }],
    }) }));
    expect(typed.status).toBe(201);
    expect(await held()).toHaveLength(2);
  });

  it("takes the costs file the pub took out back in to the same lines", async () => {
    state.caller = "alice";
    expect((await costs()).status).toBe(201);
    const file = await (await take(PUB, "costs")).text();
    await verify("alice", RIVAL);
    const back = await bring({
      venueId: RIVAL, kind: "costs", text: file, separator: ",", skip: 1, columns: { date: 0, supplier: 1, product: 2, pack: 3, quantity: 4, cost: 5, inPack: null },
      costFor: "row", vat: "out", key: "attempt-0008", shown: SHOWN,
    });
    expect((await back.json()).saved).toMatchObject({ added: 2, refused: 0 });
    expect((await held(RIVAL)).sort()).toEqual((await held()).sort());
  });
});

describe("a closed trading day from the till", () => {
  it("refuses a partial recipe and protects counts already taken after service", async () => {
    const { GET: day } = await import("@/app/api/business/day/route");
    state.caller = "alice";
    const line = { name: "Gin", pack: "70 cl bottle", parTenths: 10, supplier: "Shop", tied: false };
    const product = stockLineKey(line.name, line.pack);
    const costs = pubCostsStore();
    const stock = pubStockStore();
    await stock.add(PUB, "alice", [line]);
    const id = (await stock.read(PUB))[0]!.id;
    await stock.count(PUB, "alice", id, product, 50);
    await costs.addLines(PUB, "alice", [{ product: line.name, supplier: line.supplier, pack: line.pack, quantity: 1, costPence: 1300, invoiceDate: "2025-06-02" }]);
    const text = "Day\tItem\tSold\tGross\tRefunds\n01/06/2025\tGIN\t4\t23.00\t0";
    const request = { venueId: PUB, kind: "till", text, fields: ["House gin"] };
    const recipe = [{ productKey: product, ml: 25 }];
    await costs.setSpec(PUB, "alice", "House gin", [...recipe, { productKey: "missing|no-size", ml: 35 }]);
    expect((await bring(request)).status).toBe(400);
    await costs.setSpec(PUB, "alice", "House gin", recipe);
    const { stamp, stock: shown } = await (await bring(request)).json();
    expect(shown).toMatchObject([{ name: "Gin", skip: "Already counted after service." }]);
    expect((await bring({ ...request, confirm: true, stamp })).status).toBe(201);
    expect((await stock.read(PUB))[0]!.onHandTenths).toBe(50);
    const response = await day(new Request(`https://pubmaxxing.com/api/business/day?venueId=${PUB}&day=2025-06-01&profit=1`));
    expect(await response.json()).toMatchObject({ profit: { source: "till", gross: 2300, cost: null, grossProfit: null, missing: ["House gin"] } });
  });

  it("previews its pours and refunds, counts existing tabs once, and never books a second report", async () => {
    const { GET: day } = await import("@/app/api/business/day/route");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      state.caller = "alice";
      vi.setSystemTime(new Date("2026-10-04T13:00Z"));
      const stock = pubStockStore();
      const costs = pubCostsStore();
      const field = "Red, 250 ml";
      const line = { name: "Red", pack: "75 cl bottle", parTenths: 10, supplier: "Shop", tied: false };
      const product = stockLineKey(line.name, line.pack);
      await stock.add(PUB, "alice", [line]);
      const id = (await stock.read(PUB))[0]!.id;
      await stock.count(PUB, "alice", id, product, 100);
      await costs.addLines(PUB, "alice", [{ product: line.name, supplier: line.supplier, pack: line.pack, quantity: 1, costPence: 600, invoiceDate: "2026-10-04" }]);
      await costs.linkDrink(PUB, "alice", field, product);
      vi.setSystemTime(new Date("2026-10-05T15:00Z"));
      const tab = await pubTabsStore().open(PUB, "alice", "Bar", randomUUID());
      await pubTabsStore().change(PUB, "alice", tab!.id, 0, randomUUID(), () => ({
        status: "open", lines: [{ field, name: field, quantity: 1, unitPence: 600 }],
        pours: [{ field, unitPence: 600, product, micro: 3333333 }],
      }));
      await pubTabsStore().change(PUB, "alice", tab!.id, 1, randomUUID(), (current) => ({ status: "closed", lines: current.lines }));
      vi.setSystemTime(new Date("2026-10-06T09:00Z"));
      const text = "Day,Item,Sold,Gross,Refunds\n2026-10-05,RED250,3,18.00,1.20";
      const request = { venueId: PUB, kind: "till", text, fields: [field] };
      const preview = await bring(request);
      expect(preview.status).toBe(200);
      const { report, stamp } = await preview.json();
      expect(report).toMatchObject({ gross: 1800, refunds: 120, cost: 600, fromTabs: 1 });
      expect((await stock.read(PUB))[0]!.onHandTenths).toBe(97);
      expect((await bring({ ...request, fields: [] })).status).toBe(400);
      expect((await bring({ ...request, confirm: true, stamp: "changed" })).status).toBe(409);
      expect((await bring({ ...request, text: text + "\n2026-10-05,RED250,3,18.00,1.20" })).status).toBe(400);
      const save = { ...request, confirm: true, stamp };
      expect((await bring(save)).status).toBe(201);
      expect((await bring(save)).status).toBe(409);
      expect((await stock.read(PUB))[0]!.onHandTenths).toBe(90);
      const getProfit = () => day(new Request(`https://pubmaxxing.com/api/business/day?venueId=${PUB}&day=2026-10-05&profit=1`));
      expect(await (await getProfit()).json()).toMatchObject({ profit: { net: 1400, grossProfit: 800, source: "till" } });
      await stock.move(PUB, "alice", [{ lineId: id, lineKey: product, kind: "waste", tenths: -5, key: "broken-wine" }]);
      await stock.count(PUB, "alice", id, product, 80);
      const next = await day(new Request(`https://pubmaxxing.com/api/business/day?venueId=${PUB}&day=2026-10-06&profit=1`));
      expect(await next.json()).toMatchObject({ profit: { source: "tabs", waste: 300, afterWaste: -300, differences: [{ name: "Red", tenths: -5 }] } });
      state.caller = "bob";
      expect((await getProfit()).status).toBe(403);
      expect((await bring(request)).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a till day reconciles what the cellar actually booked", () => {
  const field = "House, bottle";
  const line = { name: "House", pack: "330 ml bottle", parTenths: 10, supplier: "Shop", tied: false };
  const key = stockLineKey(line.name, line.pack);
  const at = (time: string) => vi.setSystemTime(new Date(`2026-09-${time}:00Z`));
  const till = (n: number, date: string) => ({ venueId: PUB, kind: "till", fields: [field], text: `Day,Item,Sold,Gross,Refunds\n2026-09-${date},Beer,${n},${6 * n},0` });
  const save = async (n: number, date: string, account = "alice") => {
    state.caller = account;
    const request = till(n, date);
    const { stamp } = await (await bring(request)).json();
    return bring({ ...request, confirm: true, stamp });
  };
  const profit = async (date: string) => {
    const { GET: day } = await import("@/app/api/business/day/route");
    const reply = await day(new Request(`https://pubmaxxing.com/api/business/day?venueId=${PUB}&day=2026-09-${date}&profit=1`));
    return (await reply.json()).profit;
  };
  let id: string;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("01T12:00");
    await pubStockStore().add(PUB, "alice", [line]);
    id = (await pubStockStore().read(PUB))[0]!.id;
    await pubStockStore().count(PUB, "alice", id, key, 100);
    await pubCostsStore().addLines(PUB, "alice", [{ product: line.name, supplier: line.supplier, pack: line.pack, quantity: 1, costPence: 120, invoiceDate: "2026-09-01" }]);
    state.caller = "alice";
  });
  afterEach(() => vi.useRealTimers());

  it("repairs an unbooked drink while respecting an earlier product and its return", async () => {
    const other = { ...line, name: "Old" };
    const product = stockLineKey(other.name, other.pack);
    await pubStockStore().add(PUB, "alice", [other]);
    const old = (await pubStockStore().read(PUB)).find((row) => row.name === other.name)!;
    await pubStockStore().count(PUB, "alice", old.id, product, 100);
    await pubCostsStore().addLines(PUB, "alice", [{ product: other.name, supplier: other.supplier, pack: other.pack, quantity: 1, costPence: 200, invoiceDate: "2026-09-01" }]);
    at("02T12:00");
    const tabs = pubTabsStore();
    const tab = await tabs.open(PUB, "alice", "Bar", randomUUID());
    const set = (quantity: number, revision: number, micro = 0) => tabs.change(PUB, "alice", tab!.id, revision, randomUUID(), () => ({
      status: "open", lines: [{ field, name: field, quantity, unitPence: 600 }],
      pours: micro ? [{ field, unitPence: 600, product, micro }] : [],
    }));
    await set(2, 0, 20_000_000);
    await set(1, 1);
    await set(2, 2);
    await tabs.change(PUB, "alice", tab!.id, 3, randomUUID(), (current) => ({ status: "closed", lines: current.lines }));
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    at("03T12:00");
    const request = till(2, "02");
    const first = await (await bring(request)).json();
    expect(first.questions).toMatchObject([{ quantity: 1, choice: null }]);
    const tooMany = { [first.questions[0].key]: 2 };
    expect((await bring({ ...request, choices: tooMany, stamp: first.stamp, confirm: true })).status).toBe(400);
    const choices = { [first.questions[0].key]: 1 };
    const { stamp } = await (await bring({ ...request, choices })).json();
    expect((await bring({ ...request, choices, confirm: true, stamp })).status).toBe(201);
    const lines = await pubStockStore().read(PUB);
    expect(lines.map((row) => row.onHandTenths)).toEqual([90, 90]);
    expect(await profit("02")).toMatchObject({ gross: 1200, cost: 320 });
  });

  it("reconciles a till pour in the next physical count without changing that count", async () => {
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    at("05T12:00");
    await pubStockStore().count(PUB, "alice", id, key, 90);
    expect((await profit("05")).differences).toHaveLength(1);
    expect((await save(1, "04")).status).toBe(201);
    expect((await pubStockStore().read(PUB))[0]!.onHandTenths).toBe(90);
    expect((await profit("05")).differences).toEqual([]);
  });

  it("does not assign a full day's sales to either side of a count taken during service", async () => {
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    at("10T14:00");
    await pubStockStore().count(PUB, "alice", id, key, 90);
    at("11T12:00");
    await pubStockStore().count(PUB, "alice", id, key, 80);
    expect((await save(2, "10")).status).toBe(201);
    for (const date of ["10", "11"]) expect(await profit(date)).toMatchObject({ differences: [], review: ["House"] });
    expect((await pubStockStore().read(PUB))[0]!.onHandTenths).toBe(80);
  });

  it.each([
    { date: "12", count: 1, extra: 1 }, { date: "14", count: 1, extra: 0 },
    { date: "23", count: 2, extra: 1 }, { date: "24", count: 1, extra: 1 },
  ])("asks how many pours of each ingredient to add on day $date", async ({ date, count, extra }) => {
    const mixer = { ...line, name: "Lemonade" };
    const product = stockLineKey(mixer.name, mixer.pack);
    await pubStockStore().add(PUB, "alice", [mixer]);
    const added = (await pubStockStore().read(PUB)).find((row) => row.name === mixer.name)!;
    await pubStockStore().count(PUB, "alice", added.id, product, 100);
    const parts = [{ productKey: key, ml: 165 }, { productKey: product, ml: 165 }];
    // Only gaps in the original recipe can need a manual stock adjustment.
    const served = date === "24" ? [...parts, { productKey: "other|330 ml bottle", ml: 165 }] : parts;
    await pubCostsStore().setSpec(PUB, "alice", "Shandy", served);
    at(`${date}T12:00`);
    const tabs = pubTabsStore();
    const tab = await tabs.open(PUB, "alice", "Bar", randomUUID());
    for (let i = 0; i < count; i++) await tabs.change(PUB, "alice", tab!.id, i, randomUUID(), () => ({
      status: "open", lines: [{ field: "Shandy", name: "Shandy", quantity: i + 1, unitPence: 600 }],
      specs: [{ field: "Shandy", parts: served }],
      pours: [{ field: "Shandy", unitPence: 600, product: key, micro: 5_000_000 }],
    }));
    await tabs.change(PUB, "alice", tab!.id, count, randomUUID(), (current) => ({ status: "closed", lines: current.lines }));
    at("25T12:00");
    await pubCostsStore().setSpec(PUB, "alice", "Shandy", date === "24" ? parts.slice(1) : parts);
    const request = { ...till(count, date), fields: ["Shandy"] };
    const first = await (await bring(request)).json();
    expect(first.stock).toEqual([]);
    expect(first.questions).toHaveLength(date === "24" ? 2 : 1);
    expect(first.questions.at(-1)).toMatchObject({ quantity: count, choice: null });
    expect((await bring({ ...request, confirm: true, stamp: first.stamp })).status).toBe(400);
    const choices = Object.fromEntries(first.questions.map((q: { key: string; ingredient: string }) => [q.key, q.ingredient.startsWith("lemonade") ? extra : 0]));
    const { stamp } = await (await bring({ ...request, choices })).json();
    for (const invalid of [-1, count + 1, 0.5, "1"]) {
      expect((await bring({ ...request, choices: { ...choices, [first.questions[0].key]: invalid }, confirm: true, stamp })).status).toBe(400);
    }
    expect((await bring({ ...request, choices, confirm: true, stamp: first.stamp })).status).toBe(409);
    expect((await bring({ ...request, choices, confirm: true, stamp })).status).toBe(201);
    expect((await pubStockStore().read(PUB)).map((row) => row.onHandTenths)).toEqual([100 - count * 5, 100 - extra * 5]);
    expect(await profit(date)).toMatchObject(extra ? { cost: null, missing: ["Shandy"] } : { cost: 60 });
  });

  it.each(["delete", "rename"])("does not infer a new product after a line %s", async (action) => {
    const other = { ...line, name: "Other" };
    const product = stockLineKey(other.name, other.pack);
    const date = action === "delete" ? "26" : "27";
    at(`${date}T12:00`);
    const tabs = pubTabsStore();
    const tab = await tabs.open(PUB, "alice", "Bar", randomUUID());
    await tabs.change(PUB, "alice", tab!.id, 0, randomUUID(), () => ({
      status: "open", lines: [{ field, name: field, quantity: 1, unitPence: 600 }],
      pours: [{ field, unitPence: 600, product: key, micro: 10_000_000 }],
    }));
    await tabs.change(PUB, "alice", tab!.id, 1, randomUUID(), (current) => ({ status: "closed", lines: current.lines }));
    if (action === "delete") {
      await pubStockStore().remove(PUB, id);
      await pubStockStore().add(PUB, "alice", [other]);
    } else await pubStockStore().edit(PUB, id, other);
    await pubCostsStore().linkDrink(PUB, "alice", field, product);
    await pubCostsStore().addLines(PUB, "alice", [{ product: other.name, supplier: other.supplier, pack: other.pack, quantity: 1, costPence: 200, invoiceDate: "2026-09-01" }]);
    at("28T12:00");
    const request = till(1, date);
    const first = await (await bring(request)).json();
    expect(first.stock).toEqual([]);
    expect(first.report.cost).toBe(120);
    expect(first.questions).toEqual([]);
    expect((await bring({ ...request, confirm: true, stamp: first.stamp })).status).toBe(201);
    expect(await profit(date)).toMatchObject({ cost: 120, missing: [] });
  });

  it("reconciles a later report without changing its saved finances", async () => {
    const other = { ...line, name: "Other" };
    await pubStockStore().add(PUB, "alice", [other]);
    await pubCostsStore().linkDrink(PUB, "alice", field, stockLineKey(other.name, other.pack));
    at("17T12:00");
    await pubStockStore().count(PUB, "alice", id, key, 90);
    at("18T12:00");
    expect((await save(1, "17")).status).toBe(201);
    const wednesday = await profit("17");
    expect(wednesday.differences).toMatchObject([{ tenths: -10 }]);
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    expect((await save(1, "16")).status).toBe(201);
    expect(await profit("17")).toEqual({ ...wednesday, differences: [] });
  });

  it.each([true, false])("uses the newer pour only when re-adding a drink after a count was recorded (%s)", async (recorded) => {
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    const date = recorded ? "19" : "18";
    at(`${date}T12:00`);
    const tabs = pubTabsStore();
    const tab = await tabs.open(PUB, "alice", "Bar", randomUUID());
    const set = (quantity: number, revision: number, micro = 0) => tabs.change(PUB, "alice", tab!.id, revision, randomUUID(), () => ({
      status: "open", lines: [{ field, name: field, quantity, unitPence: 600 }],
      pours: micro ? [{ field, unitPence: 600, product: key, micro }] : [],
    }));
    await set(2, 0, 20_000_000);
    await pubStockStore().count(PUB, "alice", id, key, 80);
    await set(1, 1);
    await set(2, 2, recorded ? 10_000_000 : 0);
    await tabs.change(PUB, "alice", tab!.id, 3, randomUUID(), (current) => ({ status: "closed", lines: current.lines }));
    at("20T12:00");
    if (!recorded) {
      expect(await profit(date)).toMatchObject({ source: "tabs", cost: null });
      const request = till(2, date);
      const { questions, stamp } = await (await bring(request)).json();
      expect(questions).toMatchObject([{ field, quantity: 1, choice: null }]);
      expect((await bring({ ...request, confirm: true, stamp })).status).toBe(400);
      expect((await pubStockStore().read(PUB))[0]!.onHandTenths).toBe(80);
      return;
    }
    expect(await profit("19")).toMatchObject({ source: "tabs", cost: 240 });
    expect((await save(2, "19")).status).toBe(201);
    expect(await profit("19")).toMatchObject({ source: "till", cost: 240 });
    expect((await pubStockStore().read(PUB))[0]!.onHandTenths).toBe(70);
  });

  it("leaves waste unknown after a deleted line has taken away the evidence", async () => {
    const other = { ...line, name: "Other" };
    await pubStockStore().add(PUB, "alice", [other]);
    await pubCostsStore().linkDrink(PUB, "alice", field, stockLineKey(other.name, other.pack));
    at("21T12:00");
    await pubStockStore().move(PUB, "alice", [{ lineId: id, lineKey: key, kind: "waste", tenths: -10, key: "broken-bottle" }]);
    await pubStockStore().remove(PUB, id);
    at("22T12:00");
    expect((await save(1, "21")).status).toBe(201);
    expect(await profit("21")).toMatchObject({ waste: null, afterWaste: null });
  });

  it("keeps waste and its cost after a line is deleted", async () => {
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    at("06T12:00");
    await pubStockStore().move(PUB, "alice", [{ lineId: id, lineKey: key, kind: "waste", tenths: -10, key: "broken-bottle" }]);
    at("07T12:00");
    expect((await save(1, "06")).status).toBe(201);
    const before = await profit("06");
    expect(before).toMatchObject({ waste: 120, afterWaste: 260 });
    await pubStockStore().remove(PUB, id);
    expect(await profit("06")).toEqual(before);
  });

  it("hides a former operator's figures without allowing a duplicate day", async () => {
    await pubCostsStore().linkDrink(PUB, "alice", field, key);
    at("09T12:00");
    expect((await save(1, "08")).status).toBe(201);
    const store = venueOperatorsStore();
    const alice = (await store.getForAccountVenue("alice", PUB))!;
    await store.setState(alice.id, "revoked", alice.createdAt);
    await verify("bob", PUB);
    await pubStockStore().add(PUB, "bob", [line]);
    await pubCostsStore().linkDrink(PUB, "bob", field, key);
    expect((await save(1, "08", "bob")).status).toBe(409);
    expect(await profit("08")).toMatchObject({ source: "tabs", gross: 0 });
    await verify("alice", PUB);
    expect(await profit("08")).toMatchObject({ source: "till", gross: 600 });
  });
});

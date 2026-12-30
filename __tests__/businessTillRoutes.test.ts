import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/authServer", () => ({ callerAuthIdentity: async () => ({ id: "alice" }) }));
vi.mock("@/lib/venueAliases", async (original) => ({
  ...await original<typeof import("@/lib/venueAliases")>(), storedVenueIds: async (id: string) => [id],
}));

import { GET } from "@/app/api/business/day/route";
import { POST } from "@/app/api/business/import/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { __resetPubTabs, pubTabsStore } from "@/lib/pubTabsStore";
import { __resetPubTill, pubTillStore } from "@/lib/pubTillStore";
import type { TabPour } from "@/lib/tabSales";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const pub = "venue-1yd70c7";
const stock = pubStockStore();
const costs = pubCostsStore();
const tabs = pubTabsStore();
const key = (name: string) => name + "|330 ml bottle";
const drink = (field: string, quantity = 1) => ({ field, name: field, quantity, unitPence: 600 });
const pour = (field: string, product: string, micro = 10_000_000) => ({ field, unitPence: 600, product: key(product), micro });
const at = (day: string) => vi.setSystemTime(new Date(`2026-08-${day}T12:00Z`));
let tab: string;
let revision: number;
const add = async (lines: ReturnType<typeof drink>[], pours: TabPour[] = []) => {
  const specs = (await costs.pours(pub))?.specs ?? [];
  return tabs.change(pub, "alice", tab, revision++, randomUUID(), () => ({ status: "open", lines, pours, specs }));
};
const close = () => tabs.change(pub, "alice", tab, revision, randomUUID(), (row) => ({ status: "closed", lines: row.lines }));
const sales = (day: string, ...lines: ReturnType<typeof drink>[]) => {
  const date = `2026-08-${day}`;
  const text = ["Day,Item,Sold,Gross,Refunds", ...lines.map(({ quantity }, i) => `${date},D${i},${quantity},${quantity * 6},0`)].join("\n");
  return {
    bring: (choices = {}, stamp?: string) => POST(new Request("https://pubmaxxing.com/api/business/import", {
      method: "POST", body: JSON.stringify({ venueId: pub, kind: "till", fields: lines.map((row) => row.field), text, choices, confirm: !!stamp, stamp }),
    })),
    profit: async () => (await (await GET(new Request(`https://pubmaxxing.com/api/business/day?venueId=${pub}&day=${date}&profit=1`))).json()).profit,
  };
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("01");
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubCosts();
  __resetPubTabs();
  __resetPubTill();
  __resetPubStock();
  const operators = venueOperatorsStore();
  const claim = await operators.claim({ accountId: "alice", venueId: pub, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await operators.setState(claim.id, "verified", claim.createdAt);
  const products = ["beer", "soda"].map((name) => ({ name, pack: "330 ml bottle", parTenths: 10, supplier: "Shop", tied: false }));
  await stock.add(pub, "alice", products);
  for (const row of await stock.read(pub)) await stock.count(pub, "alice", row.id, key(row.name), 100);
  await costs.addLines(pub, "alice", products.map(({ name, supplier, pack }) =>
    ({ product: name, supplier, pack, quantity: 1, costPence: 120, invoiceDate: "2026-08-01" })));
  tab = (await tabs.open(pub, "alice", "Bar", randomUUID()))!.id;
  revision = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("keeps the whole booked shandy after the pub removes the mixer and changes the recipe", async () => {
  const parts = ["beer", "soda"].map((name) => ({ productKey: key(name), ml: 165 }));
  await costs.setSpec(pub, "alice", "Shandy", parts);
  at("02");
  await add([drink("Shandy")], [pour("Shandy", "beer", 5_000_000), pour("Shandy", "soda", 5_000_000)]);
  await close();
  at("03");
  await stock.remove(pub, (await stock.read(pub)).find((row) => row.name === "soda")!.id);
  await costs.setSpec(pub, "alice", "Shandy", parts.slice(0, 1));
  const day = sales("02", drink("Shandy"));
  const preview = await (await day.bring()).json();
  expect(preview).toMatchObject({ stock: [], questions: [], report: { cost: 120 } });
  expect((await day.bring({}, preview.stamp)).status).toBe(201);
  expect(await day.profit()).toMatchObject({ source: "till", cost: 120 });
  expect((await stock.read(pub))[0]!.onHandTenths).toBe(95);
});

it("asks about a replacement even when another drink booked in the same edit", async () => {
  const beer = "Beer, bottle";
  const soda = "Soda, bottle";
  at("04");
  await add([drink(beer, 2)], [pour(beer, "beer", 20_000_000)]);
  await stock.count(pub, "alice", (await stock.read(pub))[0]!.id, key("beer"), 80);
  await add([drink(beer)]);
  const lines = [drink(beer, 2), drink(soda)];
  await add(lines, [pour(soda, "soda")]);
  await close();
  await costs.linkDrink(pub, "alice", beer, key("beer"));
  await costs.linkDrink(pub, "alice", soda, key("soda"));
  at("05");
  const day = sales("04", ...lines);
  const preview = await (await day.bring()).json();
  expect(preview.questions).toMatchObject([{ field: beer, quantity: 1, choice: null }]);
  expect((await day.bring({}, preview.stamp)).status).toBe(400);
  const choices = { [preview.questions[0].key]: 1 };
  const { stamp } = await (await day.bring(choices)).json();
  expect((await day.bring(choices, stamp)).status).toBe(201);
  expect((await day.bring(choices, stamp)).status).toBe(409);
  expect((await stock.read(pub)).map((row) => row.onHandTenths)).toEqual([80, 90]);
  expect(await day.profit()).toMatchObject({ source: "till", cost: 360, review: ["beer"] });
});

it("allows unrelated unbooked lines to be matched after service", async () => {
  at("06");
  const fields = ["Beer, bottle", "Soda, bottle", "Water, bottle"];
  const lines = fields.map((field) => drink(field));
  await add(lines.slice(0, 1), [pour(fields[0]!, "beer")]);
  await add(lines.slice(0, 2));
  await add(lines);
  await close();
  at("07");
  for (const field of fields) await costs.linkDrink(pub, "alice", field, key(field === fields[0] ? "beer" : "soda"));
  const day = sales("06", ...lines);
  const preview = await (await day.bring()).json();
  expect(preview.questions).toMatchObject([{ field: fields[1], quantity: 1 }, { field: fields[2], quantity: 1 }]);
  const choices = Object.fromEntries(preview.questions.map((q: { key: string }) => [q.key, 1]));
  const { stamp } = await (await day.bring(choices)).json();
  expect((await day.bring(choices, stamp)).status).toBe(201);
  expect((await stock.read(pub)).map((row) => row.onHandTenths)).toEqual([90, 80]);
  expect(await day.profit()).toMatchObject({ source: "till", cost: 360 });
});

it("leaves older tab servings unknown and only deducts additional till sales", async () => {
  at("08");
  const field = "Beer, bottle";
  await add([drink(field)], [pour(field, "beer")]);
  await close();
  await costs.linkDrink(pub, "alice", field, key("beer"));
  vi.spyOn(pubTillStore(), "pours").mockResolvedValue([]);
  at("09");
  const day = sales("08", drink(field, 2));
  const preview = await (await day.bring()).json();
  expect(preview).toMatchObject({ questions: [], report: { cost: null, lines: [{ unverified: 1 }] }, stock: [{ packs: 1 }] });
  expect((await day.bring({}, preview.stamp)).status).toBe(201);
  expect((await stock.read(pub))[0]!.onHandTenths).toBe(80);
  expect(await day.profit()).toMatchObject({ source: "till", cost: null, grossProfit: null, missing: [field] });
});

it("does not count an extra mixer as evidence for a distinct serving", async () => {
  at("10");
  const field = "Shandy";
  await costs.setSpec(pub, "alice", field, ["beer", "soda"].map(name => ({ productKey: key(name), ml: 165 })));
  await add([drink(field)], [pour(field, "beer", 5_000_000)]);
  await add([drink(field, 2)]);
  await close();
  at("11");
  const day = sales("10", drink(field, 2));
  const first = await (await day.bring()).json();
  const choices = (n: number) => Object.fromEntries(first.questions.map((q: { key: string; ingredient: string }) =>
    [q.key, q.ingredient.startsWith("beer") ? 0 : n]));
  expect(await (await day.bring(choices(1))).json()).toMatchObject({ report: { cost: null } });
  expect(await (await day.bring(choices(2))).json()).toMatchObject({ report: { cost: 180 } });
});

it("blocks a duplicate deduction when a tab owner leaves before the import", async () => {
  const field = "Beer, bottle";
  await costs.linkDrink(pub, "alice", field, key("beer"));
  const operators = venueOperatorsStore();
  const claim = await operators.claim({ accountId: "bob", venueId: pub, evidenceKind: "phone", evidenceNote: "Call" });
  await operators.setState(claim.id, "verified", claim.createdAt);
  at("12");
  await close();
  const other = (await tabs.open(pub, "bob", "Private group", randomUUID()))!;
  await tabs.change(pub, "bob", other.id, 0, randomUUID(), () => ({
    status: "open", lines: [drink(field)], pours: [pour(field, "beer")],
  }));
  await tabs.change(pub, "bob", other.id, 1, randomUUID(), row => ({ status: "closed", lines: row.lines }));
  at("13");
  const day = sales("12", drink(field));
  expect((await (await day.bring()).json()).stock).toEqual([]);
  await operators.setState(claim.id, "revoked", claim.createdAt);
  const response = await day.bring();
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain("Private group");
  expect((await stock.read(pub))[0]!.onHandTenths).toBe(90);
});

it("does not count a former operator's hidden waste as zero", async () => {
  const operators = venueOperatorsStore();
  const claim = await operators.claim({ accountId: "bob", venueId: pub, evidenceKind: "phone", evidenceNote: "Call" });
  await operators.setState(claim.id, "verified", claim.createdAt);
  await stock.add(pub, "bob", [{ name: "Wine", supplier: "Shop", pack: "330 ml bottle", parTenths: 10, tied: false }]);
  const line = (await stock.read(pub)).find(row => row.name === "Wine")!;
  at("14");
  await stock.move(pub, "bob", [{ lineId: line.id, lineKey: key("wine"), kind: "waste", tenths: -10, key: "broken-bottle" }]);
  await operators.setState(claim.id, "revoked", claim.createdAt);
  expect(await pubTillStore().wasteGap(pub, "2026-08-14")).toBe(true);
  expect(await pubTillStore().wasteGap(pub, "2026-08-15")).toBe(false);
});

it.each([true, false])("requires the original missing mixer even after deleting the recipe (keep base: %s)", async keepBase => {
  at("16");
  const field = "Shandy";
  const parts = ["beer", "soda"].map(name => ({ productKey: key(name), ml: 165 }));
  await costs.setSpec(pub, "alice", field, parts);
  await add([drink(field)], [pour(field, "beer", 5_000_000)]);
  await close();
  at("17");
  await costs.setSpec(pub, "alice", field, keepBase ? parts.slice(0, 1) : null);
  const day = sales("16", drink(field));
  expect((await day.profit()).tabFields).toContain(field);
  const preview = await (await day.bring()).json();
  expect(preview.report.cost).toBeNull();
  expect(preview.questions).toMatchObject([{ ingredient: expect.stringContaining("soda"), quantity: 1 }]);
  expect((await day.bring({}, preview.stamp)).status).toBe(400);
  const choices = { [preview.questions[0].key]: 1 };
  const final = await (await day.bring(choices)).json();
  expect(final.stock).toMatchObject([{ name: "soda", packs: 0.5 }]);
  expect((await day.bring(choices, final.stamp)).status).toBe(201);
  expect(await day.profit()).toMatchObject({ cost: 120 });
  expect((await stock.read(pub)).find(row => row.name === "soda")!.onHandTenths).toBe(95);
});

it("does not round a missing round twice when staff confirm all seven servings", async () => {
  const field = "Gin";
  const product = "gin|700 ml bottle";
  at("12");
  await costs.setSpec(pub, "alice", field, [{ productKey: product, ml: 25 }]);
  await add([drink(field, 7)], [{ field, unitPence: 600, product, micro: 2_500_000 }]);
  await close();
  await stock.add(pub, "alice", [{ name: "Gin", pack: "700 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  at("13");
  const day = sales("12", drink(field, 7));
  const preview = await (await day.bring()).json();
  const final = await (await day.bring({ [preview.questions[0].key]: 7 })).json();
  expect(final.stock).toMatchObject([{ packs: 0.25 }]);
});

it.each([false, true])("uses the original missing measure when a stock line is added, mixed=%s", async mixed => {
  const field = mixed ? "Shandy" : "Soda, bottle";
  const date = mixed ? "19" : "18";
  const soda = (await stock.read(pub)).find(line => line.name === "soda")!;
  await stock.remove(pub, soda.id);
  if (mixed) await costs.setSpec(pub, "alice", field, [{ productKey: key("soda"), ml: 165 }]);
  else await costs.linkDrink(pub, "alice", field, key("soda"));
  at(date);
  await add([drink(field)], [pour(field, "soda", mixed ? 5_000_000 : 10_000_000)]);
  await close();
  await stock.add(pub, "alice", [{ name: "soda", pack: "330 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  if (mixed) await costs.setSpec(pub, "alice", field, [{ productKey: key("soda"), ml: 330 }]);
  at("20");
  const day = sales(date, drink(field));
  const preview = await (await day.bring()).json();
  const choices = { [preview.questions[0].key]: 1 };
  const final = await (await day.bring(choices)).json();
  expect(final.stock).toMatchObject([{ packs: mixed ? 0.5 : 1 }]);
  expect(final.report.cost).toBe(mixed ? 60 : 120);
});

it.each(["recipe", "direct"])("keeps a missing ingredient at the size served after a %s change", async mode => {
  const field = "Soda, bottle";
  at("21");
  await costs.setSpec(pub, "alice", field, ["beer", "soda"].map(name => ({ productKey: key(name), ml: 165 })));
  await add([drink(field)], [pour(field, "beer", 5_000_000)]);
  await close();
  at("22");
  if (mode === "direct") {
    await costs.setSpec(pub, "alice", field, null);
    await costs.linkDrink(pub, "alice", field, key("soda"));
  } else {
    await costs.setSpec(pub, "alice", field, [{ productKey: key("beer"), ml: 165 }, { productKey: key("soda"), ml: 330 }]);
  }
  const day = sales("21", drink(field));
  const preview = await (await day.bring()).json();
  expect(preview.questions).toHaveLength(1);
  expect((await day.bring({}, preview.stamp)).ok).toBe(false);
  const choices = { [preview.questions[0].key]: 1 };
  const final = await (await day.bring(choices)).json();
  expect(final.stock).toMatchObject([{ name: "soda", packs: 0.5 }]);
  expect(final.report.cost).toBe(120);
  expect((await day.bring(choices, final.stamp)).status).toBe(201);
});

it("rounds a till-only quantity once for the whole product", async () => {
  const product = "gin|700 ml bottle";
  await stock.add(pub, "alice", [{ name: "Gin", pack: "700 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  await costs.setSpec(pub, "alice", "Gin", [{ productKey: product, ml: 25 }]);
  await close();
  at("15");
  const preview = await (await sales("14", drink("Gin", 7)).bring()).json();
  expect(preview.stock).toMatchObject([{ packs: 0.25 }]);
});

it.each(["soda", "water"])("costs two distinct unbooked rounds after a change to %s", async current => {
  const field = "House drink";
  for (const row of await stock.read(pub)) await stock.remove(pub, row.id);
  at("15");
  await costs.setSpec(pub, "alice", field, [{ productKey: key("beer"), ml: 330 }]);
  await add([drink(field)], [pour(field, "beer")]);
  await costs.setSpec(pub, "alice", field, [{ productKey: key("soda"), ml: 330 }]);
  await add([drink(field, 2)], [pour(field, "soda")]);
  await close();
  await stock.add(pub, "alice", ["beer", "soda"].map(name =>
    ({ name, pack: "330 ml bottle", supplier: "Shop", parTenths: 10, tied: false })));
  await costs.setSpec(pub, "alice", field, [{ productKey: key(current), ml: 330 }]);
  at("16");
  const day = sales("15", drink(field, 2));
  const first = await (await day.bring()).json();
  const choices = Object.fromEntries(first.questions.map((q: { key: string; ingredient: string }) =>
    [q.key, q.ingredient.startsWith("water") ? 0 : 1]));
  const preview = await (await day.bring(choices)).json();
  expect(preview.stock).toHaveLength(2);
  expect(preview.report.cost).toBe(240);
});

it.each(["profit", "preview"])("withholds the %s when operator access ends during a read", async view => {
  await costs.linkDrink(pub, "alice", "Beer, bottle", key("beer"));
  await close();
  at("24");
  const day = sales("23", drink("Beer, bottle"));
  const operators = venueOperatorsStore();
  const claim = (await operators.getForAccountVenue("alice", pub))!;
  vi.spyOn(pubTillStore(), "read").mockImplementationOnce(async () => {
    await operators.setState(claim.id, "revoked", claim.createdAt);
    return null;
  });
  const response = view === "profit"
    ? await GET(new Request(`https://pubmaxxing.com/api/business/day?venueId=${pub}&day=2026-08-23&profit=1`))
    : await day.bring();
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "NOT_VERIFIED_OPERATOR" });
});

it("blocks a final import if a historic ingredient has no known pack size", async () => {
  at("08");
  const field = "Shandy";
  const beer = { productKey: key("beer"), ml: 165 };
  await costs.setSpec(pub, "alice", field, [beer, { productKey: "soda|case", ml: 165 }]);
  await add([drink(field)], [pour(field, "beer", 5_000_000)]);
  await close();
  await costs.setSpec(pub, "alice", field, [beer]);
  at("09");
  const day = sales("08", drink(field));
  const preview = await (await day.bring()).json();
  expect((await day.bring({}, preview.stamp)).ok).toBe(false);
  expect(await pubTillStore().read(pub, "2026-08-08")).toBeNull();
});

it.each(["lost", "added", "missing"])("withholds a saved report after access changes, writer=%s", async access => {
  const operators = venueOperatorsStore();
  const claim = await operators.claim({ accountId: "bob", venueId: pub, evidenceKind: "phone", evidenceNote: "Call" });
  await operators.setState(claim.id, "verified", claim.createdAt);
  await close();
  at("25");
  const { tradingDayOn } = await import("@/lib/dayBook");
  const day = tradingDayOn("2026-08-24")!;
  const store = pubTillStore();
  const report: Parameters<typeof store.save>[3] = { day: day.day, gross: 600, cost: 120, refunds: 0, fromTabs: 0, lines: [],
    profit: { source: "till", day: day.day, gross: 600, refunds: 0, net: 500, cost: 120, grossProfit: 380,
      waste: null, afterWaste: null, missing: [], differences: [], review: [] } };
  const authors = await (await import("@/lib/pubRows.server")).pubRows(pub);
  expect(await store.save(pub, "bob", day, report, [], [], await store.costVersion(authors, day), authors)).toBe("saved");
  if (access !== "lost") {
    if (access === "added") await operators.setState(claim.id, "revoked", claim.createdAt);
    const read = store.read;
    vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
      vi.spyOn(operators, "verifiedOperatorAccountIds").mockResolvedValueOnce(access === "added" ? ["alice", "bob"] : ["alice"]);
      return read(...args);
    });
  }
  if (access === "lost") vi.spyOn(store, "differences").mockImplementationOnce(async () => {
    await operators.setState(claim.id, "revoked", claim.createdAt);
    return new Map();
  });
  expect(await sales("24").profit()).toBeUndefined();
});

it("allocates odd pennies once across the whole day", async () => {
  await close();
  await costs.addLines(pub, "alice", [{ product: "soda", supplier: "Shop", pack: "330 ml bottle",
    quantity: 1, costPence: 121, invoiceDate: "2026-08-02" }]);
  for (const field of ["Red", "Blue"]) await costs.setSpec(pub, "alice", field, [{ productKey: key("soda"), ml: 165 }]);
  at("25");
  const day = sales("24", drink("Red"), drink("Blue"));
  const preview = await (await day.bring()).json();
  expect(preview.stock).toMatchObject([{ packs: 1 }]);
  expect(preview.report.cost).toBe(121);
  expect(preview.report.lines.map((line: { cost: number }) => line.cost).sort()).toEqual([60, 61]);
});

it("adds seven separate missing pours before rounding the stock deduction", async () => {
  const product = "gin|700 ml bottle";
  await costs.setSpec(pub, "alice", "Gin", [{ productKey: product, ml: 25 }]);
  at("25");
  for (let i = 1; i <= 7; i++) {
    await add([drink("Gin", i)], [{ field: "Gin", unitPence: 600, product, micro: 357143 }]);
  }
  await close();
  await stock.add(pub, "alice", [{ name: "Gin", pack: "700 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  at("26");
  const day = sales("25", drink("Gin", 7));
  const preview = await (await day.bring()).json();
  const final = await (await day.bring({ [preview.questions[0].key]: 7 })).json();
  expect(final.stock).toMatchObject([{ packs: 0.25 }]);
});

it.each([
  ["till", 175, 3, 645, 452], ["till", 125, 5, 771, 643], ["recipe", 175, 3, 645, 452], ["link", 175, 3, 645, 452],
] as const)("rounds half pennies up for %s sales of %i ml", async (source, ml, count, costPence, expected) => {
  const product = "wine|750 ml bottle";
  const field = source === "link" ? `Wine, ${ml} ml` : "Wine";
  await stock.add(pub, "alice", [{ name: "Wine", pack: "750 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  await costs.addLines(pub, "alice", [{ product: "wine", supplier: "Shop", pack: "750 ml bottle", quantity: 1, costPence, invoiceDate: "2026-08-02" }]);
  if (source === "link") await costs.linkDrink(pub, "alice", field, product);
  else await costs.setSpec(pub, "alice", field, [{ productKey: product, ml }]);
  at("24");
  if (source !== "till") await add([drink(field, count)], [{ field, unitPence: 600, product, micro: Math.round(1e7 * ml / 750) * count }]);
  await close();
  at("25");
  const day = sales("24", drink(field, count));
  const preview = await (await day.bring()).json();
  expect(preview.report.cost).toBe(expected);
  if (source !== "till") expect(preview.stock).toEqual([]);
  expect((await day.bring({}, preview.stamp)).status).toBe(201);
  expect(await day.profit()).toMatchObject({ cost: expected, grossProfit: 500 * count - expected });
});

it("recovers recipe shares for missing pours rounded by the batch", async () => {
  const product = "gin|700 ml bottle";
  await costs.setSpec(pub, "alice", "Gin", [{ productKey: product, ml: 25 }]);
  at("25");
  let total = 0;
  for (const n of [5, 5, 4]) {
    total += n;
    await add([drink("Gin", total)], [{ field: "Gin", unitPence: 600, product, micro: Math.round(1e7 * n / 28) }]);
  }
  await close();
  await stock.add(pub, "alice", [{ name: "Gin", pack: "700 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  await costs.addLines(pub, "alice", [{ product: "gin", supplier: "Shop", pack: "700 ml bottle", quantity: 1, costPence: 1799, invoiceDate: "2026-08-25" }]);
  at("26");
  const day = sales("25", drink("Gin", total));
  const preview = await (await day.bring()).json();
  const choices = Object.fromEntries(preview.questions.map((q: {key: string; quantity: number}) => [q.key, q.quantity]));
  const final = await (await day.bring(choices)).json();
  expect(final.stock).toMatchObject([{ packs: 0.5 }]);
  expect(final.report.cost).toBe(900);
});

it("reverses the full net sale on a later refund without returning the drink to stock", async () => {
  const field = "Beer, bottle";
  await costs.linkDrink(pub, "alice", field, key("beer"));
  await close();
  at("27");
  for (const [date, figures, net, cost] of [["24", "1,6.75,0", 563, 120], ["25", "0,0,6.75", -563, 0]] as const) {
    if (!cost) await costs.linkDrink(pub, "alice", field, null);
    const text = `Day,Item,Sold,Gross,Refunds\n2026-08-${date},Beer,${figures}`;
    const bring = (stamp?: string) => POST(new Request("https://pubmaxxing.com/api/business/import", {
      method: "POST", body: JSON.stringify({ venueId: pub, kind: "till", fields: [field], text, confirm: !!stamp, stamp }),
    }));
    const preview = await (await bring()).json();
    if (!cost) expect(preview.stock).toEqual([]);
    expect((await bring(preview.stamp)).status).toBe(201);
    expect(await sales(date).profit()).toMatchObject({ net, cost, grossProfit: net - cost });
  }
});

it("requires another preview when the team changes even if sales have not changed", async () => {
  await costs.linkDrink(pub, "alice", "Beer, bottle", key("beer"));
  await close();
  at("26");
  const day = sales("25", drink("Beer, bottle"));
  const preview = await (await day.bring()).json();
  const operators = venueOperatorsStore();
  const claim = await operators.claim({ accountId: "bob", venueId: pub, evidenceKind: "phone", evidenceNote: "Call" });
  await operators.setState(claim.id, "verified", claim.createdAt);
  expect((await day.bring({}, preview.stamp)).status).toBe(409);
  const current = await (await day.bring()).json();
  expect(current.report).toEqual(preview.report);
  expect((await day.bring({}, current.stamp)).status).toBe(201);
});

it("rounds a shared bottle once across tabs and additional till sales", async () => {
  const product = "gin|700 ml bottle";
  await stock.add(pub, "alice", [{ name: "Gin", pack: "700 ml bottle", supplier: "Shop", parTenths: 10, tied: false }]);
  const line = (await stock.read(pub)).find(row => row.name === "Gin")!;
  await stock.count(pub, "alice", line.id, product, 100);
  await costs.setSpec(pub, "alice", "Gin", [{ productKey: product, ml: 25 }]);
  at("14");
  for (let i = 1; i <= 4; i++) await add([drink("Gin", i)], [{ field: "Gin", unitPence: 600, product, micro: 357143 }]);
  await close();
  at("15");
  const day = sales("14", drink("Gin", 7));
  const preview = await (await day.bring()).json();
  expect(preview.stock).toMatchObject([{ packs: 0.1071428 }]);
  expect((await day.bring({}, preview.stamp)).status).toBe(201);
  expect((await stock.read(pub)).find(row => row.id === line.id)?.onHandTenths).toBe(98);
});

it("keeps a fully booked drink after the pub removes its last recipe", async () => {
  await costs.setSpec(pub, "alice", "Shandy", [{ productKey: key("beer"), ml: 165 }]);
  at("14");
  await add([drink("Shandy")], [pour("Shandy", "beer", 5_000_000)]);
  await close();
  at("15");
  const day = sales("14", drink("Shandy"));
  await costs.setSpec(pub, "alice", "Shandy", [{ productKey: key("soda"), ml: 165 }]);
  expect(await day.profit()).toMatchObject({ cost: 60 });
  expect(await (await day.bring()).json()).toMatchObject({ stock: [], questions: [], report: { cost: 60 } });
  await costs.setSpec(pub, "alice", "Shandy", null);
  for (const line of await stock.read(pub)) await stock.remove(pub, line.id);
  expect(await day.profit()).toMatchObject({ cost: 60, tabFields: ["Shandy"] });
  expect((await sales("14", drink("Shandy", 2)).bring()).ok).toBe(false);
  const preview = await (await day.bring()).json();
  expect(preview).toMatchObject({ stock: [], report: { cost: 60 } });
  expect((await day.bring({}, preview.stamp)).status).toBe(201);
});

it("rejects a recipe change between the confirmation read and the stock write", async () => {
  const change = (ml: number) => costs.setSpec(pub, "alice", "Shandy", [{ productKey: key("beer"), ml }]);
  await change(165);
  await close();
  at("15");
  const day = sales("14", drink("Shandy"));
  const preview = await (await day.bring()).json();
  const save = pubTillStore().save;
  vi.spyOn(pubTillStore(), "save").mockImplementationOnce(async (...args) => {
    await change(330);
    return save(...args);
  });
  expect((await day.bring({}, preview.stamp)).status).toBe(409);
  expect((await (await day.bring()).json()).stock).toMatchObject([{ packs: 1 }]);
});

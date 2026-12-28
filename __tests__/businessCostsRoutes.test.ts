// A pub's supplier costs: only its verified operator reads or changes them, a
// read of an invoice photo saves nothing, and a pub with no cost tables yet
// reads as not ready.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claudeJsonResponse } from "@/__tests__/helpers/claudeWire";

const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));
vi.mock("@/lib/uploadedImage.server", () => ({
  prepareUploadedImage: async () => ({ bytes: Buffer.from([0xff, 0xd8, 0xff]) }),
}));
vi.mock("@/lib/paidSpendBudget.server", () => ({ paidSpendBudgetRefusal: async () => null }));

import { DELETE, GET, PATCH, POST } from "@/app/api/business/costs/route";
import { POST as readInvoice } from "@/app/api/business/costs/read/route";
import { GET as nearbyPrices } from "@/app/api/business/prices/nearby/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetOperatorProposals } from "@/lib/operatorProposalsStore";
import { productKey } from "@/lib/pubCosts";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const LINE = { supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 16000, invoiceDate: "2026-12-03" };
const URL = "https://pubmaxxing.com/api/business/costs";

async function verify(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(filed.id, "verified", filed.createdAt);
}
async function revoke(accountId: string, venueId: string) {
  const claim = (await venueOperatorsStore().getForAccountVenue(accountId, venueId))!;
  expect(await venueOperatorsStore().setState(claim.id, "revoked", claim.createdAt)).toBe(true);
}
const read = (venueId: string) => GET(new Request(`${URL}?venueId=${venueId}`));
const nearby = (venueId: string) => nearbyPrices(new Request(`https://pubmaxxing.com/api/business/prices/nearby?venueId=${venueId}`));
const send = (handler: (request: Request) => Promise<Response>, method: string, body: Record<string, unknown>) =>
  handler(new Request(URL, { method, body: JSON.stringify(body) }));
function photo(venueId: string): Request {
  const form = new FormData();
  form.set("venueId", venueId);
  form.set("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "invoice.jpg", { type: "image/jpeg" }));
  return new Request(`${URL}/read`, { method: "POST", body: form });
}

let provider: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  state.caller = null;
  __resetPintDrops();
  __resetVenueOperators();
  __resetOperatorProposals();
  __resetPubCosts();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  provider = vi.fn(async () => claudeJsonResponse({ supplier: "Fennel & Hart", invoiceDate: "2026-12-17", lines: [
    { product: "Guinness", pack: "11 gal keg", quantity: 2, netCostPence: 34560, confidence: "clear" },
  ] }));
  vi.stubGlobal("fetch", provider);
  await verify("alice", PUB);
  await verify("bob", RIVAL);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a pub's costs", () => {
  it("answers everyone but the pub's operator alike, and gives a rival nothing", async () => {
    state.caller = "alice";
    expect((await send(POST, "POST", { venueId: PUB, lines: [LINE] })).status).toBe(201);
    const id = (await pubCostsStore().read(PUB)).lines[0]?.id;

    const attempts = (venueId: string) => [
      () => read(venueId), () => send(POST, "POST", { venueId, lines: [LINE] }),
      () => send(PATCH, "PATCH", { venueId, draughtLossPercent: 20 }), () => send(DELETE, "DELETE", { venueId, id }),
      () => send(PATCH, "PATCH", { venueId, field: "Negroni, single drink", parts: [{ productKey: productKey(LINE.product, LINE.pack), ml: 25 }] }),
      () => readInvoice(photo(venueId)), () => nearby(venueId),
    ];
    state.caller = null;
    for (const attempt of attempts(PUB)) expect((await attempt()).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) {
      for (const attempt of attempts(venueId)) {
        const response = await attempt();
        expect(response.status).toBe(403);
        expect(await response.text()).not.toMatch(/Guinness|Fennel|16000/);
      }
    }
    expect(provider).not.toHaveBeenCalled();
    expect(await pubCostsStore().read(PUB)).toMatchObject({ lines: [{ id }], specs: [], draughtLossPercent: 5 });
    expect(await (await read(RIVAL)).json()).toMatchObject({ ready: true, products: [] });
    state.caller = "alice";
    const around = await (await nearby(PUB)).json();
    expect(around.withinKm).toBe(2);
    for (const row of around.nearby) expect(row.pubs).toBeGreaterThanOrEqual(3);
  });

  it("shows the profit on a drink once its operator links a confirmed cost, and the rise on the next invoice", async () => {
    state.caller = "alice";
    const costs = async () => (await read(PUB)).json();
    const drink = (await costs()).drinks.find((row: { field: string }) => row.field.endsWith(", pint"));
    expect(drink).toMatchObject({ margin: null, gap: "no_cost" });
    const key = productKey(LINE.product, LINE.pack);
    expect((await send(PATCH, "PATCH", { venueId: PUB, field: drink.field, productKey: key })).status).toBe(400);
    expect((await send(POST, "POST", { venueId: PUB, lines: [LINE, { ...LINE, pack: "keg" }] })).status).toBe(400);
    expect((await costs()).products).toEqual([]);

    await send(POST, "POST", { venueId: PUB, lines: [LINE] });
    expect((await send(POST, "POST", { venueId: PUB, lines: [LINE] })).status).toBe(201);
    expect((await pubCostsStore().read(PUB)).lines).toHaveLength(1);
    expect((await send(PATCH, "PATCH", { venueId: PUB, field: drink.field, productKey: key })).status).toBe(200);
    await send(POST, "POST", { venueId: PUB, lines: [{ ...LINE, invoiceDate: "2026-12-17", costPence: 17280 }] });
    const linked = (await costs()).drinks.find((row: { field: string }) => row.field === drink.field);
    expect(linked.product).toMatchObject({ packCostPence: 17280, rise: { percent: 8, since: "2026-12-03" } });
    expect(linked.margin.costPence).toBeCloseTo((17280 * 568) / (49_984 * 0.95), 4);

    expect((await send(PATCH, "PATCH", { venueId: PUB, draughtLossPercent: 26 })).status).toBe(400);
    expect((await send(PATCH, "PATCH", { venueId: PUB, draughtLossPercent: 0 })).status).toBe(200);
    expect((await costs()).drinks.find((row: { field: string }) => row.field === drink.field).margin.costPence).toBeCloseTo(17280 / 88, 4);
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id: linked.product.lineId })).json()).toEqual({ removed: true });
    expect((await costs()).products).toMatchObject([{ packCostPence: 16000, rise: null }]);
  });

  it("costs a mixed drink from the ingredients its operator gives, and only from the pub's own invoices", async () => {
    state.caller = "alice";
    const gin = { ...LINE, product: "Gin", pack: "70 cl bottle", costPence: 1750 };
    await send(POST, "POST", { venueId: PUB, lines: [gin] });
    const costs = async () => (await read(PUB)).json();
    const field = (await costs()).drinks.find((row: { gap: string }) => row.gap === "no_size").field;
    const mix = (parts: unknown) => send(PATCH, "PATCH", { venueId: PUB, field, parts });
    const key = productKey(gin.product, gin.pack);
    for (const bad of [[], [{ productKey: key, ml: 0 }], [{ productKey: key, ml: 25 }, { productKey: key, ml: 25 }]]) expect((await mix(bad)).status).toBe(400);
    expect((await mix([{ productKey: "vodka|70 cl bottle", ml: 25 }])).status).toBe(400);
    const offList = await send(PATCH, "PATCH", { venueId: PUB, field: "Made up fizz, single drink", parts: [{ productKey: key, ml: 50 }] });
    expect(await offList.json()).toMatchObject({ code: "UNKNOWN_DRINK" });
    expect((await pubCostsStore().read(PUB)).specs).toEqual([]);

    expect((await mix([{ productKey: key, ml: 0.1 }])).status).toBe(200);
    expect((await mix([{ productKey: key, ml: 50 }])).status).toBe(200);
    const mixed = async () => (await costs()).drinks.find((row: { field: string }) => row.field === field);
    expect((await mixed()).margin.costPence).toBeCloseTo(125, 5);
    await send(POST, "POST", { venueId: PUB, lines: [{ ...gin, invoiceDate: "2026-12-17", costPence: 2100 }] });
    expect((await mixed()).margin.costPence).toBeCloseTo(150, 5);
    expect((await mix(null)).status).toBe(200);
    expect(await mixed()).toMatchObject({ parts: null, margin: null, gap: "no_size" });
  });

  it("shows a later operator of the same pub nothing the earlier one wrote, and gives it back when the earlier one returns", async () => {
    const costs = async () => (await read(PUB)).json();
    state.caller = "alice";
    const pint = (await costs()).drinks.find((row: { field: string }) => row.field.endsWith(", pint")).field;
    const key = productKey(LINE.product, LINE.pack);
    await send(POST, "POST", { venueId: PUB, lines: [LINE] });
    expect((await send(PATCH, "PATCH", { venueId: PUB, field: pint, productKey: key })).status).toBe(200);
    expect((await send(PATCH, "PATCH", { venueId: PUB, draughtLossPercent: 12 })).status).toBe(200);
    expect((await send(PATCH, "PATCH", { venueId: PUB, spiritMeasureMl: 35 })).status).toBe(200);
    const mixedDrink = (await costs()).drinks.find((row: { gap: string }) => row.gap === "no_size").field;
    const recipe = { venueId: PUB, field: mixedDrink, parts: [{ productKey: key, ml: 284 }] };
    expect((await send(PATCH, "PATCH", recipe)).status).toBe(200);
    const aliceLine = (await costs()).products[0].lineId;

    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const fresh = await read(PUB);
    expect(await fresh.clone().text()).not.toMatch(/Fennel|16000|guinness\|/i);
    expect(await fresh.json()).toMatchObject({ ready: true, draughtLossPercent: 5, spiritMeasureMl: 25, products: [] });
    expect((await costs()).drinks.every((row: { gap: string; parts: unknown }) => row.gap !== null && row.parts === null)).toBe(true);
    // Carol cannot write a recipe from, or take away, what she cannot see.
    expect((await send(PATCH, "PATCH", recipe)).status).toBe(400);
    expect((await send(PATCH, "PATCH", { ...recipe, parts: null })).status).toBe(200);
    // Carol cannot link to, or remove, a cost she cannot see. Her own copy of the same invoice is hers.
    expect((await send(PATCH, "PATCH", { venueId: PUB, field: pint, productKey: key })).status).toBe(400);
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id: aliceLine })).json()).toEqual({ removed: false });
    expect((await send(POST, "POST", { venueId: PUB, lines: [{ ...LINE, costPence: 17000 }] })).status).toBe(201);
    expect((await costs()).products).toMatchObject([{ packCostPence: 17000, rise: null }]);

    // A wrong revoke loses nothing: Alice is approved again and two staff of one pub share.
    await revoke("carol", PUB);
    await verify("alice", PUB);
    state.caller = "alice";
    expect(await costs()).toMatchObject({ draughtLossPercent: 12, spiritMeasureMl: 35, products: [{ lineId: aliceLine, packCostPence: 16000 }] });
    expect((await costs()).drinks.find((row: { field: string }) => row.field === pint).product).toMatchObject({ key });
    expect((await costs()).drinks.find((row: { field: string }) => row.field === mixedDrink).parts).toEqual(recipe.parts);
    await verify("carol", PUB);
    expect((await pubCostsStore().read(PUB)).lines).toHaveLength(2);
  });

  it("links a cost only to a drink on the pub's list, and takes only a measure a pub may pour", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, lines: [LINE] });
    const link = { venueId: PUB, productKey: productKey(LINE.product, LINE.pack) };
    expect(await (await send(PATCH, "PATCH", { ...link, field: "Made up lager, pint" })).json()).toMatchObject({ code: "UNKNOWN_DRINK" });
    expect((await pubCostsStore().read(PUB)).links).toEqual([]);
    for (const spiritMeasureMl of [30, 50, "35", 35.4]) expect((await send(PATCH, "PATCH", { venueId: PUB, spiritMeasureMl })).status).toBe(400);
    expect((await send(PATCH, "PATCH", { venueId: PUB, spiritMeasureMl: 35.5 })).status).toBe(200);
    expect(await (await read(PUB)).json()).toMatchObject({ spiritMeasureMl: 35.5, draughtLossPercent: 5 });
  });

  it("proposes what the photo shows and saves none of it", async () => {
    state.caller = "alice";
    const response = await readInvoice(photo(PUB));
    expect(response.status).toBe(200);
    expect((await response.json()).proposals).toMatchObject([{ product: "Guinness", quantity: 2, costPence: 34560, invoiceDate: "2026-12-17" }]);
    provider.mockResolvedValue(new Response("upstream", { status: 502 }));
    expect(await (await readInvoice(photo(PUB))).json()).toMatchObject({ code: "INVOICE_READ_FAILED" });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await readInvoice(photo(PUB))).status).toBe(503);
    expect((await pubCostsStore().read(PUB)).lines).toEqual([]);
  });

  it("reads as not ready, without an error, until the cost tables exist", async () => {
    state.caller = "alice";
    const missing = new Error("Could not find the table 'public.pub_cost_lines' in the schema cache");
    vi.spyOn(pubCostsStore(), "read").mockRejectedValue(missing);
    vi.spyOn(pubCostsStore(), "addLines").mockRejectedValue(missing);
    const response = await read(PUB);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ready: false, specsReady: false, draughtLossPercent: 5, spiritMeasureMl: 25, products: [], drinks: [] });
    expect(await (await send(POST, "POST", { venueId: PUB, lines: [LINE] })).json()).toMatchObject({ code: "COSTS_NOT_READY" });

    // The cost tables are there and the table of ingredients is not: costs still read, and ingredients are not offered.
    const key = productKey(LINE.product, LINE.pack);
    vi.mocked(pubCostsStore().read).mockResolvedValue({ lines: [{ ...LINE, id: "1" }], links: [], specs: null, draughtLossPercent: 5, spiritMeasureMl: null });
    vi.spyOn(pubCostsStore(), "setSpec").mockRejectedValue(new Error("Could not find the table 'public.pub_drink_specs' in the schema cache"));
    expect(await (await read(PUB)).json()).toMatchObject({ ready: true, specsReady: false, products: [{ key }] });
    const onList = (await (await read(PUB)).json()).drinks[0].field;
    const mix = await send(PATCH, "PATCH", { venueId: PUB, field: onList, parts: [{ productKey: key, ml: 25 }] });
    expect(await mix.json()).toMatchObject({ code: "COSTS_NOT_READY" });
  });
});

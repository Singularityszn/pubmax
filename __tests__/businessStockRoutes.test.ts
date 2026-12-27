// A pub's stock list: only its verified operator reads or changes it, a count
// saves as the operator goes, a delivery, waste and a sale change what a line
// holds until the next count, and a pub with no stock table yet reads as not ready.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));

import { DELETE, GET, PATCH, POST } from "@/app/api/business/stock/route";
import { appendStockMoves } from "@/lib/businessStock.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { STOCK_LINES_MAX } from "@/lib/pubStock";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const LINE = { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false };
const URL = "https://pubmaxxing.com/api/business/stock";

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
const send = (handler: (request: Request) => Promise<Response>, method: string, body: Record<string, unknown>) =>
  handler(new Request(URL, { method, body: JSON.stringify(body) }));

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

describe("a pub's stock list", () => {
  it("answers everyone but the pub's operator alike, and gives a rival nothing", async () => {
    state.caller = "alice";
    expect((await send(POST, "POST", { venueId: PUB, line: LINE })).status).toBe(201);
    const id = (await pubStockStore().read(PUB))[0]?.id;

    const attempts = (venueId: string) => [
      () => read(venueId), () => send(POST, "POST", { venueId, line: { ...LINE, name: "Stout" } }), () => send(POST, "POST", { venueId, fromInvoices: true }),
      () => send(PATCH, "PATCH", { venueId, id, countTenths: 0 }), () => send(PATCH, "PATCH", { venueId, id, line: { ...LINE, tied: true } }),
      () => send(DELETE, "DELETE", { venueId, id }),
      () => GET(new Request(`${URL}?venueId=${venueId}&line=${id}`)), () => send(POST, "POST", { venueId, id, move: { kind: "delivery", tenths: 20 } }),
    ];
    state.caller = null;
    for (const attempt of attempts(PUB)) expect((await attempt()).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) {
      for (const attempt of attempts(venueId)) {
        const response = await attempt();
        expect(response.status).toBe(403);
        expect(await response.text()).not.toMatch(/Guinness|Fennel/);
      }
    }
    // Bob holds Alice's line id and still cannot touch it through his own pub.
    expect((await send(PATCH, "PATCH", { venueId: RIVAL, id, countTenths: 0 })).status).toBe(400);
    expect(await (await send(DELETE, "DELETE", { venueId: RIVAL, id })).json()).toEqual({ removed: false });
    expect((await send(POST, "POST", { venueId: RIVAL, id, move: { kind: "delivery", tenths: 20 } })).status).toBe(400);
    expect((await GET(new Request(`${URL}?venueId=${RIVAL}&line=${id}`))).status).toBe(400);
    expect(await appendStockMoves(PUB, "bob", [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: -5 }])).toBe(0);
    expect(await pubStockStore().moves(PUB, "guinness|11 gal keg", 50)).toEqual([]);
    expect(await pubStockStore().read(PUB)).toEqual([{ ...LINE, id, countTenths: null, countedAt: null, onHandTenths: null }]);
    expect(await (await read(RIVAL)).json()).toEqual({ ready: true, lines: [], fromInvoices: 0 });
  });

  it("keeps a list, saves a count and starts from confirmed invoice lines", async () => {
    state.caller = "alice";
    await pubCostsStore().addLines(PUB, "alice", [
      { supplier: "Fennel & Hart", product: "Guinness", pack: "11 gal keg", quantity: 1, costPence: 16000, invoiceDate: "2026-12-03" },
      { supplier: "Vine Yard", product: "House red", pack: "6 x 75 cl", quantity: 1, costPence: 3600, invoiceDate: "2026-12-03" },
    ]);
    expect((await send(POST, "POST", { venueId: PUB, line: LINE })).status).toBe(201);
    expect((await send(POST, "POST", { venueId: PUB, line: { ...LINE, name: "guinness " } })).status).toBe(409);
    expect((await send(POST, "POST", { venueId: PUB, line: { ...LINE, parTenths: 0 } })).status).toBe(400);
    expect(await (await read(PUB)).json()).toMatchObject({ ready: true, lines: [{ name: "Guinness", countTenths: null }], fromInvoices: 1 });

    expect(await (await send(POST, "POST", { venueId: PUB, fromInvoices: true })).json()).toEqual({ added: 1 });
    expect(await (await send(POST, "POST", { venueId: PUB, fromInvoices: true })).json()).toEqual({ added: 0 });
    const lines = (await (await read(PUB)).json()).lines as { id: string; name: string }[];
    expect(lines.map((line) => line.name)).toEqual(["Guinness", "House red"]);
    const [guinness, red] = lines;

    expect((await send(PATCH, "PATCH", { venueId: PUB, id: guinness!.id, countTenths: 14 })).status).toBe(200);
    for (const countTenths of [-1, 1.5, 10_000, "14", undefined]) {
      expect((await send(PATCH, "PATCH", { venueId: PUB, id: guinness!.id, countTenths })).status).toBe(400);
    }
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 14, countedAt: expect.any(String) });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...LINE, name: "Guinness" } })).status).toBe(409);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...LINE, name: "House red", parTenths: 30, tied: true } })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ parTenths: 30, tied: true, countTenths: null });

    const kept = { ...LINE, name: "House red", parTenths: 40 };
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, countTenths: 7 })).status).toBe(200);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: kept })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ parTenths: 40, countTenths: 7 });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...kept, pack: "12 x 75 cl" } })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ pack: "12 x 75 cl", countTenths: null, countedAt: null });
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id: red!.id })).json()).toEqual({ removed: true });
    expect(await pubStockStore().read(PUB)).toHaveLength(1);
  });

  it("adds a delivery, takes away waste and sales, and starts again from each count", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    const move = (body: Record<string, unknown>) => send(POST, "POST", { venueId: PUB, id, move: body });
    const moves = async () => (await (await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).json()) as { ready: boolean; moves: Record<string, unknown>[] };
    const held = async () => (await (await read(PUB)).json()).lines[0] as { countTenths: number | null; onHandTenths: number | null };

    // Before its first count a line stays not counted, whatever arrives.
    expect((await move({ kind: "delivery", tenths: 10 })).status).toBe(201);
    expect(await held()).toMatchObject({ countTenths: null, onHandTenths: null });

    expect((await send(PATCH, "PATCH", { venueId: PUB, id, countTenths: 14 })).status).toBe(200);
    expect(await held()).toMatchObject({ countTenths: 14, onHandTenths: 14 });
    expect((await move({ kind: "delivery", tenths: 20, note: "Thursday drop" })).status).toBe(201);
    expect((await move({ kind: "waste", tenths: 5 })).status).toBe(201);
    // A closed tab takes its drinks away. A product the list does not hold is left out.
    expect(await appendStockMoves(PUB, "alice", [
      { lineKey: "guinness|11 gal keg", kind: "sale", tenths: -3.4 }, { lineKey: "mild|9 gal firkin", kind: "sale", tenths: -1 },
    ])).toBe(1);
    expect(await held()).toMatchObject({ countTenths: 14, onHandTenths: 26 });
    await expect(appendStockMoves(PUB, "alice", [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: 3 }])).rejects.toThrow(RangeError);

    for (const bad of [{ kind: "sale", tenths: 5 }, { kind: "count", tenths: 5 }, { kind: "delivery", tenths: 0 }, { kind: "waste", tenths: 2.5 }, {}]) {
      expect(await (await move(bad)).json()).toMatchObject({ code: "INVALID_STOCK_MOVE" });
    }
    expect((await send(POST, "POST", { venueId: PUB, id: "a3330000-0000-4000-8000-00000000000f", move: { kind: "delivery", tenths: 5 } })).status).toBe(400);

    const listed = await moves();
    expect(listed.ready).toBe(true);
    expect(listed.moves.map((row) => `${String(row.kind)}:${String(row.tenths)}:${String(row.note)}`))
      .toEqual(["sale:-3.4:null", "waste:-5:null", "delivery:20:Thursday drop", "count:14:null", "delivery:10:null"]);
    expect(JSON.stringify(listed)).not.toMatch(/alice|writtenBy|written_by/);

    // A new count starts again from what was counted.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, countTenths: 4 })).status).toBe(200);
    expect(await held()).toMatchObject({ countTenths: 4, onHandTenths: 4 });
    expect((await moves()).moves).toHaveLength(6);
  });

  it("shows a later operator of the same pub none of the earlier operator's list, and gives it back when the earlier one returns", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id, countTenths: 14 });
    await send(POST, "POST", { venueId: PUB, id, move: { kind: "delivery", tenths: 20 } });

    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const fresh = await read(PUB);
    expect(await fresh.clone().text()).not.toMatch(/Guinness|Fennel/);
    expect(await fresh.json()).toEqual({ ready: true, lines: [], fromInvoices: 0 });
    // The earlier line's id opens nothing, and the same product does not answer as one she already holds.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, countTenths: 0 })).status).toBe(400);
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id })).json()).toEqual({ removed: false });
    expect((await send(POST, "POST", { venueId: PUB, line: LINE })).status).toBe(201);
    // Her line of the same product starts with none of the earlier moves.
    const hers = (await pubStockStore().read(PUB))[0]!.id;
    expect(await (await GET(new Request(`${URL}?venueId=${PUB}&line=${hers}`))).json()).toEqual({ ready: true, moves: [] });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: hers, countTenths: 3 })).status).toBe(200);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ id: hers, countTenths: 3, onHandTenths: 3 }]);

    await revoke("carol", PUB);
    await verify("alice", PUB);
    state.caller = "alice";
    expect(await pubStockStore().read(PUB)).toMatchObject([{ id, countTenths: 14, onHandTenths: 34 }]);
  });

  it("holds a list at its limit", async () => {
    state.caller = "alice";
    const lines = Array.from({ length: STOCK_LINES_MAX + 5 }, (_, index) => ({ ...LINE, name: `Line ${index}` }));
    expect(await pubStockStore().add(PUB, "alice", lines)).toBe(STOCK_LINES_MAX);
    expect(await (await send(POST, "POST", { venueId: PUB, line: LINE })).json()).toMatchObject({ code: "STOCK_LIST_FULL" });
    expect(await pubStockStore().add(PUB, "alice", [LINE])).toBe(0);
    expect(await pubStockStore().read(PUB)).toHaveLength(STOCK_LINES_MAX);
  });

  it("reads as not ready, without an error, until the stock table exists", async () => {
    state.caller = "alice";
    const missing = new Error("Could not find the table 'public.pub_stock_lines' in the schema cache");
    vi.spyOn(pubStockStore(), "read").mockRejectedValue(missing);
    const response = await read(PUB);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ready: false, lines: [], fromInvoices: 0 });
    expect(await (await send(POST, "POST", { venueId: PUB, line: LINE })).json()).toMatchObject({ code: "STOCK_NOT_READY" });
  });

  it("keeps the list and its counts before the record of moves exists, and says a move is not ready", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, countTenths: 14 })).status).toBe(200);
    vi.spyOn(pubStockStore(), "moves").mockRejectedValue(new Error("Could not find the table 'public.pub_stock_moves' in the schema cache"));
    vi.spyOn(pubStockStore(), "move").mockRejectedValue(Object.assign(new Error("Could not find the function public.append_pub_stock_moves"), { code: "PGRST202" }));
    expect(await (await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).json()).toEqual({ ready: false, moves: [] });
    const refused = await send(POST, "POST", { venueId: PUB, id, move: { kind: "delivery", tenths: 20 } });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "STOCK_NOT_READY" });
    expect(await (await read(PUB)).json()).toMatchObject({ ready: true, lines: [{ countTenths: 14, onHandTenths: 14 }] });
  });
});

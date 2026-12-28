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
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const LINE = { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false };
const KEY = stockLineKey(LINE.name, LINE.pack);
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
/** A new key for each attempt, as a screen makes one. */
let attempt = 0;
const key = () => `attempt-${(attempt += 1)}`;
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
      () => send(PATCH, "PATCH", { venueId, id, key: stockLineKey(LINE.name, LINE.pack), countTenths: 0 }), () => send(PATCH, "PATCH", { venueId, id, line: { ...LINE, tied: true } }),
      () => send(DELETE, "DELETE", { venueId, id }),
      () => GET(new Request(`${URL}?venueId=${venueId}&line=${id}`)), () => send(POST, "POST", { venueId, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } }),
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
    expect((await send(PATCH, "PATCH", { venueId: RIVAL, id, key: stockLineKey(LINE.name, LINE.pack), countTenths: 0 })).status).toBe(400);
    expect(await (await send(DELETE, "DELETE", { venueId: RIVAL, id })).json()).toEqual({ removed: false });
    expect((await send(POST, "POST", { venueId: RIVAL, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } })).status).toBe(400);
    expect((await GET(new Request(`${URL}?venueId=${RIVAL}&line=${id}`))).status).toBe(400);
    expect(await appendStockMoves(PUB, "bob", [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: -5, key: key() }])).toBe(0);
    expect(await pubStockStore().moves(id!, 50)).toEqual([]);
    expect(await pubStockStore().read(PUB)).toEqual([{ ...LINE, id, countTenths: null, countedAt: null, onHandTenths: null, lastMove: 0 }]);
    expect(await (await read(RIVAL)).json()).toEqual({ ready: true, record: true, lines: [], fromInvoices: 0 });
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

    expect((await send(PATCH, "PATCH", { venueId: PUB, id: guinness!.id, key: stockLineKey(LINE.name, LINE.pack), countTenths: 14 })).status).toBe(200);
    for (const countTenths of [-1, 1.5, 10_000, "14", undefined]) {
      expect((await send(PATCH, "PATCH", { venueId: PUB, id: guinness!.id, key: stockLineKey(LINE.name, LINE.pack), countTenths })).status).toBe(400);
    }
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 14, countedAt: expect.any(String) });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...LINE, name: "Guinness" } })).status).toBe(409);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...LINE, name: "House red", parTenths: 30, tied: true } })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ parTenths: 30, tied: true, countTenths: null });

    const kept = { ...LINE, name: "House red", parTenths: 40 };
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, key: stockLineKey(kept.name, kept.pack), countTenths: 7 })).status).toBe(200);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: kept })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ parTenths: 40, countTenths: 7 });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, line: { ...kept, pack: "12 x 75 cl" } })).status).toBe(200);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: red!.id, key: stockLineKey(kept.name, kept.pack), countTenths: 7 })).status).toBe(400);
    expect((await pubStockStore().read(PUB))[1]).toMatchObject({ pack: "12 x 75 cl", countTenths: null, countedAt: null });
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id: red!.id })).json()).toEqual({ removed: true });
    expect(await pubStockStore().read(PUB)).toHaveLength(1);
  });

  it("adds a delivery, takes away waste and sales, and starts again from each count", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    const move = (body: Record<string, unknown>) => send(POST, "POST", { venueId: PUB, id, key: KEY, move: { key: key(), ...body } });
    const moves = async () => (await (await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).json()) as { ready: boolean; moves: Record<string, unknown>[] };
    const held = async () => (await (await read(PUB)).json()).lines[0] as { countTenths: number | null; onHandTenths: number | null };

    // Before its first count a line stays not counted, whatever arrives.
    expect((await move({ kind: "delivery", tenths: 10 })).status).toBe(201);
    expect(await held()).toMatchObject({ countTenths: null, onHandTenths: null });

    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 14 })).status).toBe(200);
    expect(await held()).toMatchObject({ countTenths: 14, onHandTenths: 14 });
    expect((await move({ kind: "delivery", tenths: 20, note: "Thursday drop" })).status).toBe(201);
    expect((await move({ kind: "waste", tenths: 5 })).status).toBe(201);
    // A closed tab takes its drinks away, to six decimals of a tenth. A product the list does not hold is left out.
    // What the line holds is still a whole tenth: 14 + 20 - 5 - 3.409091 is 26 on the screen.
    expect(await appendStockMoves(PUB, "alice", [
      { lineKey: "guinness|11 gal keg", kind: "sale", tenths: -3.409091, key: "tab:0007:1" }, { lineKey: "mild|9 gal firkin", kind: "sale", tenths: -1, key: "tab:0007:2" },
    ])).toBe(1);
    expect(await held()).toMatchObject({ countTenths: 14, onHandTenths: 26 });
    // Waste never adds, and a sale of nothing is no sale.
    await expect(appendStockMoves(PUB, "alice", [{ lineKey: "guinness|11 gal keg", kind: "waste", tenths: 3, key: key() }])).rejects.toThrow(RangeError);
    await expect(appendStockMoves(PUB, "alice", [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: 0, key: key() }])).rejects.toThrow(RangeError);

    for (const bad of [{ kind: "sale", tenths: 5 }, { kind: "count", tenths: 5 }, { kind: "delivery", tenths: 0 }, { kind: "waste", tenths: 2.5 }, {},
      // A move with no key, or a key that is not one, is refused: nothing could tell a repeat from a second delivery.
      { kind: "delivery", tenths: 5, key: undefined }, { kind: "delivery", tenths: 5, key: "short" }, { kind: "delivery", tenths: 5, key: 12345678 }]) {
      expect(await (await move(bad)).json()).toMatchObject({ code: "INVALID_STOCK_MOVE" });
    }
    expect((await send(POST, "POST", { venueId: PUB, id: "a3330000-0000-4000-8000-00000000000f", key: KEY, move: { kind: "delivery", tenths: 5, key: key() } })).status).toBe(400);

    const listed = await moves();
    expect(listed.ready).toBe(true);
    expect(listed.moves.map((row) => `${String(row.kind)}:${String(row.tenths)}:${String(row.note)}`))
      .toEqual(["sale:-3.409091:null", "waste:-5:null", "delivery:20:Thursday drop", "count:14:null", "delivery:10:null"]);
    expect(JSON.stringify(listed)).not.toMatch(/alice|writtenBy|written_by/);

    // A new count starts again from what was counted.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 4 })).status).toBe(200);
    expect(await held()).toMatchObject({ countTenths: 4, onHandTenths: 4 });
    expect((await moves()).moves).toHaveLength(6);

    // A change of par keeps the record. A line that becomes another product starts it again: the old product's deliveries are not the new one's.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, line: { ...LINE, parTenths: 30 } })).status).toBe(200);
    expect((await moves()).moves).toHaveLength(6);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, line: { ...LINE, name: "Tidewater Best", parTenths: 30 } })).status).toBe(200);
    expect(await moves()).toEqual({ ready: true, moves: [] });
    expect(await held()).toMatchObject({ name: "Tidewater Best", countTenths: null, onHandTenths: null, lastMove: 0 });

    // A screen that still shows Guinness sends its delivery and its waste for that line. They are refused as its count is, and nothing is booked.
    expect(await (await move({ kind: "delivery", tenths: 20 })).json()).toMatchObject({ code: "INVALID_REQUEST" });
    expect((await move({ kind: "waste", tenths: 5 })).status).toBe(400);
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 9 })).status).toBe(400);
    expect((await send(POST, "POST", { venueId: PUB, id, move: { kind: "delivery", tenths: 20, key: key() } })).status).toBe(400);
    expect(await moves()).toEqual({ ready: true, moves: [] });
    // The screen reads the list again and sends the product the line is now.
    const now = stockLineKey("Tidewater Best", LINE.pack);
    expect((await send(POST, "POST", { venueId: PUB, id, key: now, move: { kind: "delivery", tenths: 20, key: key() } })).status).toBe(201);
    expect((await moves()).moves).toMatchObject([{ kind: "delivery", tenths: 20 }]);
  });

  it("shows a later operator of the same pub none of the earlier operator's list, and gives it back when the earlier one returns", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id, key: stockLineKey(LINE.name, LINE.pack), countTenths: 14 });
    await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } });

    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const fresh = await read(PUB);
    expect(await fresh.clone().text()).not.toMatch(/Guinness|Fennel/);
    expect(await fresh.json()).toEqual({ ready: true, record: true, lines: [], fromInvoices: 0 });
    // The earlier line's id opens nothing, and the same product does not answer as one she already holds.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: stockLineKey(LINE.name, LINE.pack), countTenths: 0 })).status).toBe(400);
    expect(await (await send(DELETE, "DELETE", { venueId: PUB, id })).json()).toEqual({ removed: false });
    expect((await send(POST, "POST", { venueId: PUB, line: LINE })).status).toBe(201);
    // Her line of the same product starts with none of the earlier moves.
    const hers = (await pubStockStore().read(PUB))[0]!.id;
    expect(await (await GET(new Request(`${URL}?venueId=${PUB}&line=${hers}`))).json()).toEqual({ ready: true, moves: [] });
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: hers, key: KEY, countTenths: 3 })).status).toBe(200);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ id: hers, countTenths: 3, onHandTenths: 3 }]);

    await revoke("carol", PUB);
    await verify("alice", PUB);
    state.caller = "alice";
    expect(await pubStockStore().read(PUB)).toMatchObject([{ id, countTenths: 14, onHandTenths: 34 }]);
  });

  it("books a delivery sent twice once, and a sale sent twice once", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 10 });
    // The reply to the first try is lost, so the phone sends the same attempt again.
    const delivery = { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 20, key: "delivery-thursday-1" } };
    expect((await send(POST, "POST", delivery)).status).toBe(201);
    expect((await send(POST, "POST", delivery)).status).toBe(201);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ onHandTenths: 30 }]);
    const sale: Parameters<typeof appendStockMoves>[2] = [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: -3, key: "tab:0009:1" }];
    expect(await appendStockMoves(PUB, "alice", sale)).toBe(1);
    expect(await appendStockMoves(PUB, "alice", sale)).toBe(1);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ onHandTenths: 27 }]);
    expect(await pubStockStore().moves(id, 50)).toHaveLength(3);
    // A hand move never takes the key of an order's delivery or a tab's sale, so it cannot stop one from being booked.
    for (const taken of ["order:b3400000-0000-4000-8000-000000000001", "tab:0009:1", "tab:0009:2"]) {
      const refused = await send(POST, "POST", { ...delivery, key: KEY, move: { ...delivery.move, key: taken } });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "INVALID_STOCK_MOVE" });
    }
    // An `order:` key is the delivery of that order alone, under both backends.
    await expect(appendStockMoves(PUB, "alice", [{ lineKey: "guinness|11 gal keg", kind: "delivery", tenths: 10, key: "order:b3400000-0000-4000-8000-000000000001" }])).rejects.toThrow(RangeError);
    await expect(pubStockStore().move(PUB, "alice", [{ lineKey: "guinness|11 gal keg", kind: "delivery", tenths: 10, key: "order:b3400000-0000-4000-8000-000000000001" }])).rejects.toThrow();
    expect(await pubStockStore().moves(id, 50)).toHaveLength(3);
    // A second delivery is a new attempt with its own key.
    expect((await send(POST, "POST", { ...delivery, key: KEY, move: { ...delivery.move, key: "delivery-friday-1" } })).status).toBe(201);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ onHandTenths: 47 }]);
  });

  it("refuses a count made on a figure that has since moved, and answers what the line holds now", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    const first = await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 14, seen: 0 });
    expect(first.status).toBe(200);
    // A saved count answers the line as it is now, and so does a saved delivery. The screen shows that line.
    const { line: counted } = await first.json() as { line: { lastMove: number } };
    expect(counted).toEqual((await pubStockStore().read(PUB))[0]);
    expect(counted).toMatchObject({ id, countTenths: 14, onHandTenths: 14 });
    let { lastMove } = counted;

    // A pint goes on a tab, and comes off it again as a returned sale: two sales after the move this phone read.
    // A sale never refuses a count, so a count during service saves. It books over the sales before it.
    expect(await appendStockMoves(PUB, "alice", [
      { lineKey: KEY, kind: "sale", tenths: -0.113636, key: "tab:0011:1:on" }, { lineKey: KEY, kind: "sale", tenths: 0.113636, key: "tab:0011:1:off" },
    ])).toBe(2);
    expect((await pubStockStore().read(PUB))[0]!.lastMove).toBe(lastMove + 2);
    const inService = await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 14, seen: lastMove });
    expect(inService.status).toBe(200);
    ({ lastMove } = (await inService.json() as { line: { lastMove: number } }).line);

    // This phone shows 1.4. Another phone takes in two packs.
    const delivered = await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } });
    expect(await delivered.json()).toEqual({ line: (await pubStockStore().read(PUB))[0] });
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 14, onHandTenths: 34 });
    const stale = await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 15, seen: lastMove });
    expect(stale.status).toBe(409);
    const answer = await stale.json() as { code: string; details: { line: { onHandTenths: number; lastMove: number } } };
    expect(answer).toMatchObject({ code: "STOCK_CHANGED", details: { line: { id, countTenths: 14, onHandTenths: 34 } } });
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 14, onHandTenths: 34 });

    // A tap on the new figure saves.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 35, seen: answer.details.line.lastMove })).status).toBe(200);
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 35, onHandTenths: 35 });
    // A count that names no move is a full count of the cellar, and saves.
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 12 })).status).toBe(200);
    for (const seen of [-1, 1.5, "3", null]) {
      expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 12, seen })).status).toBe(400);
    }
  });

  it("books a count once for each attempt, so a count sent again is saved whatever moved since and a 409 is never a saved count", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    const count = { venueId: PUB, id, key: KEY, countTenths: 31, seen: 0, attempt: "count:0b6f6c1e-0001" };
    expect((await send(PATCH, "PATCH", count)).status).toBe(200);
    // The answer was lost. Five pints sell and a keg comes in before the person presses "Retry".
    await appendStockMoves(PUB, "alice", Array.from({ length: 5 }, (_, pint) => ({ lineKey: KEY, kind: "sale" as const, tenths: -0.113636, key: `tab:0012:${pint}` })));
    expect((await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 10, key: key() } })).status).toBe(201);
    // The same attempt again saves nothing and answers 200 with the line as it is now. It is not stale, though a delivery came after the move it names.
    const again = await send(PATCH, "PATCH", count);
    expect(again.status).toBe(200);
    const [line] = await pubStockStore().read(PUB);
    expect(await again.json()).toEqual({ line });
    expect(line).toMatchObject({ countTenths: 31, onHandTenths: 40 });
    expect((await pubStockStore().moves(id, 50)).map((move) => move.kind)).toEqual(["delivery", "sale", "sale", "sale", "sale", "sale", "count"]);
    // A new attempt on the old move is refused, and so is the same count with no key: 409 means nothing was saved.
    for (const attempt of ["count:0b6f6c1e-0002", undefined]) {
      expect((await send(PATCH, "PATCH", { ...count, attempt })).status).toBe(409);
    }
    expect(await pubStockStore().moves(id, 50)).toHaveLength(7);
    // A key that is not a count's is no key. No hand move takes a count's key.
    for (const attempt of ["0b6f6c1e-0001", "count:short", "count:two words here", "order:b3400000-0000-4000-8000-000000000001", `count:${"k".repeat(115)}`, 7, null]) {
      expect((await send(PATCH, "PATCH", { ...count, seen: line!.lastMove, attempt })).status).toBe(400);
    }
    const byHand = await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 10, key: count.attempt } });
    expect(byHand.status).toBe(400);
    expect(await byHand.json()).toMatchObject({ code: "INVALID_STOCK_MOVE" });
    await expect(appendStockMoves(PUB, "alice", [{ lineKey: KEY, kind: "sale", tenths: -1, key: "count:0b6f6c1e-0003" }])).rejects.toThrow(RangeError);
    // A first count from a sheet names no attempt and still works as before. With a key, the attempt it already holds answers as saved.
    expect(await pubStockStore().count(PUB, "alice", id, KEY, 20, { ifNeverCounted: true })).toBe("counted");
    expect(await pubStockStore().count(PUB, "alice", id, KEY, 31, { ifNeverCounted: true, attempt: count.attempt })).toEqual({ lastMove: line!.lastMove });
    expect(await pubStockStore().moves(id, 50)).toHaveLength(7);
  });

  it("saves a first count only when asked, and says when the line already had one", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    // An import fills a count the pub has not made yet, and never writes over one it has.
    expect(await pubStockStore().count(PUB, "alice", id, KEY, 12, { ifNeverCounted: true })).toEqual({ lastMove: expect.any(Number) });
    expect(await pubStockStore().count(PUB, "alice", id, KEY, 20, { ifNeverCounted: true })).toBe("counted");
    expect(await pubStockStore().count(PUB, "alice", "a3330000-0000-4000-8000-00000000000f", KEY, 20, { ifNeverCounted: true })).toBe("missing");
    expect(await pubStockStore().read(PUB)).toMatchObject([{ countTenths: 12, onHandTenths: 12 }]);
    expect(await pubStockStore().moves(id, 50)).toHaveLength(1);
    // A count from the pub's own hand still saves.
    expect(await pubStockStore().count(PUB, "alice", id, KEY, 20)).toEqual({ lastMove: expect.any(Number) });
  });

  it("keeps a leaver's count and delivery, and shows a later operator none of it", async () => {
    await verify("dana", PUB);
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 10 });
    await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } });
    state.caller = "dana";
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 30 })).status).toBe(200);
    expect((await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "waste", tenths: 5, key: key() } })).status).toBe(201);
    expect((await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 10, key: key() } })).status).toBe(201);
    expect(await pubStockStore().read(PUB)).toMatchObject([{ countTenths: 30, onHandTenths: 35 }]);

    // Dana leaves. Her count, her waste and her delivery stand: the line belongs to the pub's list, not to her.
    await revoke("dana", PUB);
    state.caller = "alice";
    expect(await pubStockStore().read(PUB)).toMatchObject([{ countTenths: 30, onHandTenths: 35 }]);
    expect(await pubStockStore().moves(id, 50)).toHaveLength(5);

    // A later operator of the same pub reads none of it.
    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    expect(await (await read(PUB)).json()).toEqual({ ready: true, record: true, lines: [], fromInvoices: 0 });
    expect((await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).status).toBe(400);
  });

  it("shows the pub's staff the whole record of a line one of them keeps, with no account on any entry", async () => {
    await verify("dana", PUB);
    // The bar manager keeps the line. The landlord counts it and books waste with a note.
    state.caller = "dana";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    state.caller = "alice";
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 30 })).status).toBe(200);
    expect((await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "waste", tenths: 5, note: "Fobbing", key: key() } })).status).toBe(201);

    // The landlord leaves and a new member of staff joins. The bar manager stays, so the line and its whole record stay readable.
    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    expect(await pubStockStore().read(PUB)).toMatchObject([{ id, countTenths: 30, onHandTenths: 25 }]);
    const record = await (await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).text();
    const entry = { id: expect.any(String), orderId: null, at: expect.any(String) };
    expect(JSON.parse(record)).toEqual({ ready: true, moves: [{ ...entry, kind: "waste", tenths: -5, note: "Fobbing" }, { ...entry, kind: "count", tenths: 30, note: null }] });
    // An entry says what happened, never who recorded it.
    expect(record).not.toMatch(/alice|dana|written/i);

    // The bar manager leaves too. No keeper of the line runs the pub now, and the new operator reads none of it.
    await revoke("dana", PUB);
    expect(await (await read(PUB)).json()).toEqual({ ready: true, record: true, lines: [], fromInvoices: 0 });
    expect((await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).status).toBe(400);
  });

  it("books a sale named by product on the line the pub uses, when two of its lines hold the product", async () => {
    // Alice keeps Guinness and counts 1.0. She stops running the pub, and Dana starts the list again and counts 3.0.
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const old = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id: old, key: KEY, countTenths: 10 });
    await revoke("alice", PUB);
    await verify("dana", PUB);
    state.caller = "dana";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const used = (await pubStockStore().read(PUB))[0]!.id;
    await send(PATCH, "PATCH", { venueId: PUB, id: used, key: KEY, countTenths: 30 });
    // Alice runs the pub again, so both lines are readable. The sale goes to the line counted last, not to the older one.
    await verify("alice", PUB);
    expect(await appendStockMoves(PUB, "dana", [{ lineKey: "guinness|11 gal keg", kind: "sale", tenths: -3, key: "tab:0010:1" }])).toBe(1);
    const held = Object.fromEntries((await pubStockStore().read(PUB)).map((line) => [line.id, line.onHandTenths]));
    expect(held).toEqual({ [old]: 10, [used]: 27 });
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
    expect(await response.json()).toEqual({ ready: false, record: false, lines: [], fromInvoices: 0 });
    expect(await (await send(POST, "POST", { venueId: PUB, line: LINE })).json()).toMatchObject({ code: "STOCK_NOT_READY" });
  });

  it("keeps the list and its counts before the record of moves exists, and says a move is not ready", async () => {
    state.caller = "alice";
    await send(POST, "POST", { venueId: PUB, line: LINE });
    const id = (await pubStockStore().read(PUB))[0]!.id;
    expect((await send(PATCH, "PATCH", { venueId: PUB, id, key: KEY, countTenths: 14 })).status).toBe(200);
    vi.spyOn(pubStockStore(), "moves").mockRejectedValue(new Error("Could not find the table 'public.pub_stock_moves' in the schema cache"));
    vi.spyOn(pubStockStore(), "move").mockRejectedValue(Object.assign(new Error("Could not find the function public.append_pub_stock_moves"), { code: "PGRST202" }));
    expect(await (await GET(new Request(`${URL}?venueId=${PUB}&line=${id}`))).json()).toEqual({ ready: false, moves: [] });
    // The screen reads this to leave out deliveries, waste and the record until they work.
    expect(await (await read(PUB)).json()).toMatchObject({ ready: true, record: false, lines: [{ countTenths: 14 }] });
    const refused = await send(POST, "POST", { venueId: PUB, id, key: KEY, move: { kind: "delivery", tenths: 20, key: key() } });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "STOCK_NOT_READY" });
    expect(await (await read(PUB)).json()).toMatchObject({ ready: true, lines: [{ countTenths: 14, onHandTenths: 14 }] });
  });
});

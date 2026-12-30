// A pub's supplier orders: only its verified operator reads or changes them,
// an order moves one way through its statuses, and receiving one adds its
// deliveries to the stock record once.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));

import { GET, PATCH, POST } from "@/app/api/business/orders/route";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { canMoveOrder, SUPPLIER_ORDERS_CLOSED_SHOWN, SUPPLIER_ORDERS_OPEN_MAX, type OrderStatus, type SupplierOrder } from "@/lib/pubOrders";
import { __resetPubOrders, pubOrdersStore } from "@/lib/pubOrdersStore";
import { orderDrafts, stockLineKey } from "@/lib/pubStock";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const URL = "https://pubmaxxing.com/api/business/orders";
const GUINNESS = "guinness|11 gal keg";
const BEST = "tidewater best|9 gal firkin";

async function verify(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(filed.id, "verified", filed.createdAt);
}
async function revoke(accountId: string, venueId: string) {
  const claim = (await venueOperatorsStore().getForAccountVenue(accountId, venueId))!;
  expect(await venueOperatorsStore().setState(claim.id, "revoked", claim.createdAt)).toBe(true);
}
const read = async (venueId = PUB) => (await (await GET(new Request(`${URL}?venueId=${venueId}`))).json()) as { ready: boolean; orders: SupplierOrder[] };
let attempt = 0;
/** A new key for each attempt, as a screen makes one. */
const key = () => `order-attempt-${(attempt += 1)}`;
/** A POST saves an order, so it carries a key unless the test names its own. */
const send = (handler: (request: Request) => Promise<Response>, method: string, body: Record<string, unknown>) =>
  handler(new Request(URL, { method, body: JSON.stringify(method === "POST" ? { key: key(), ...body } : body) }));
const patch = (body: Record<string, unknown>) => send(PATCH, "PATCH", { venueId: PUB, ...body });
const onHand = async () => Object.fromEntries((await pubStockStore().read(PUB)).map((line) => [line.name, line.onHandTenths]));

/** Alice's pub holds two counted lines from one supplier, both under par. */
async function stocked(): Promise<{ guinness: string; best: string }> {
  await pubStockStore().add(PUB, "alice", [
    { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false },
    { name: "Tidewater Best", supplier: "Fennel & Hart", pack: "9 gal firkin", parTenths: 20, tied: false },
  ]);
  const [guinness, best] = await pubStockStore().read(PUB);
  await pubStockStore().count(PUB, "alice", guinness!.id, GUINNESS, 4);
  await pubStockStore().count(PUB, "alice", best!.id, BEST, 15);
  return { guinness: guinness!.id, best: best!.id };
}

beforeEach(async () => {
  state.caller = null;
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubStock();
  __resetPubOrders();
  __resetPubCosts();
  await verify("alice", PUB);
  await verify("bob", RIVAL);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the statuses of a supplier order", () => {
  it("moves one way: a draft is sent, received or cancelled, a sent order is received or cancelled, and a closed order stays closed", () => {
    const all: OrderStatus[] = ["draft", "sent", "received", "cancelled"];
    const allowed = all.flatMap((from) => all.filter((to) => canMoveOrder(from, to)).map((to) => `${from}>${to}`));
    expect(allowed).toEqual(["draft>sent", "draft>received", "draft>cancelled", "sent>received", "sent>cancelled"]);
  });
});

describe("a pub's supplier orders", () => {
  it("can receive all 60 products with multibyte names", async () => {
    state.caller = "alice";
    const stock = pubStockStore();
    await stock.add(PUB, "alice", Array.from({ length: 60 }, (_, n) => ({
      name: "茶".repeat(100) + n, supplier: "North", pack: "6 pack", parTenths: 20, tied: false,
    })));
    const lines = (await stock.read(PUB)).map(({ id, name, pack }) => ({ id, packs: 1, lineKey: stockLineKey(name, pack) }));
    expect(lines).toHaveLength(60);
    for (const line of lines) await stock.count(PUB, "alice", line.id, line.lineKey, 10);
    const { id } = await (await send(POST, "POST", { venueId: PUB, supplier: "North", lines })).json();
    const received = (await read()).orders[0]!.lines.map(({ lineKey }) => ({ lineKey, packs: 1 }));
    expect((await patch({ id, revision: 1, received })).status).toBe(200);
  });

  it("books one amount when two staff receive the same revision together", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const { id } = await (await send(POST, "POST", { venueId: PUB, supplier: null, lines: [{ id: guinness, packs: 3 }] })).json();
    const receive = (packs: number) => patch({ id, revision: 1, received: [{ lineKey: GUINNESS, packs }] });
    const results = await Promise.all([receive(2), receive(3)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const packs = results[0]!.ok ? 2 : 3;
    expect((await read()).orders).toMatchObject([{ status: "received", revision: 2, lines: [{ received: packs }] }]);
    expect(await onHand()).toMatchObject({ Guinness: 4 + packs * 10 });
  });

  it("keeps the order unchanged if stock cannot take the delivery", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const { id } = await (await send(POST, "POST", { venueId: PUB, supplier: null, lines: [{ id: guinness, packs: 3 }] })).json();
    vi.spyOn(pubStockStore(), "move").mockRejectedValueOnce(new Error("unavailable"));
    const receive = () => patch({ id, revision: 1, received: [{ lineKey: GUINNESS, packs: 3 }] });
    expect((await receive()).status).toBe(503);
    expect((await read()).orders).toMatchObject([{ status: "draft", revision: 1, lines: [{ received: null }] }]);
    expect((await receive()).status).toBe(200);
    expect(await onHand()).toMatchObject({ Guinness: 34 });
  });

  it("answers everyone but the pub's operator alike, and gives a rival nothing", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const { id } = (await (await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 3 }] })).json()) as { id: string };

    const attempts = (venueId: string) => [
      () => GET(new Request(`${URL}?venueId=${venueId}`)), () => send(POST, "POST", { venueId, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 1 }] }),
      () => send(PATCH, "PATCH", { venueId, id, revision: 1, status: "cancelled" }),
      () => send(PATCH, "PATCH", { venueId, id, revision: 1, received: [{ lineKey: GUINNESS, packs: 3 }] }),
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
    // Bob holds Alice's order id and her stock line id, and neither opens anything through his own pub.
    expect((await send(PATCH, "PATCH", { venueId: RIVAL, id, revision: 1, status: "cancelled" })).status).toBe(400);
    expect((await send(PATCH, "PATCH", { venueId: RIVAL, id, revision: 1, received: [{ lineKey: GUINNESS, packs: 3 }] })).status).toBe(400);
    expect((await send(POST, "POST", { venueId: RIVAL, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 1 }] })).status).toBe(400);
    expect(await read(RIVAL)).toEqual({ ready: true, orders: [] });
    state.caller = "alice";
    expect((await read()).orders).toMatchObject([{ id, status: "draft", revision: 1 }]);
    expect(await onHand()).toMatchObject({ Guinness: 4 });
  });

  it("saves an order from a draft, marks it sent, and receives it into stock once", async () => {
    state.caller = "alice";
    await stocked();
    const [draft] = orderDrafts(await pubStockStore().read(PUB), "The Lamb");
    expect(draft!.items.map((item) => `${item.packs} ${item.name}`)).toEqual(["3 Guinness", "1 Tidewater Best"]);

    const saved = await send(POST, "POST", { venueId: PUB, supplier: draft!.supplier, lines: draft!.items });
    expect(saved.status).toBe(201);
    const { id } = (await saved.json()) as { id: string };
    expect((await read()).orders).toEqual([{
      id, supplier: "Fennel & Hart", status: "draft", revision: 1, createdAt: expect.any(String), sentAt: null, closedAt: null,
      lines: [
        { lineKey: GUINNESS, name: "Guinness", pack: "11 gal keg", ordered: 3, received: null },
        { lineKey: BEST, name: "Tidewater Best", pack: "9 gal firkin", ordered: 1, received: null },
      ],
    }]);

    // A change names the revision it read. An old revision changes nothing.
    expect((await patch({ id, revision: 1, status: "sent" })).status).toBe(200);
    expect(await (await patch({ id, revision: 1, status: "cancelled" })).json()).toMatchObject({ code: "ORDER_CHANGED" });
    expect((await read()).orders).toMatchObject([{ status: "sent", revision: 2, sentAt: expect.any(String), closedAt: null }]);

    // Every line needs the packs that arrived, and nothing else is a receive.
    for (const received of [[{ lineKey: GUINNESS, packs: 3 }], [{ lineKey: GUINNESS, packs: 3 }, { lineKey: "mild|9 gal firkin", packs: 1 }],
      [{ lineKey: GUINNESS, packs: 3 }, { lineKey: GUINNESS, packs: 1 }], [{ lineKey: GUINNESS, packs: 2.5 }, { lineKey: BEST, packs: 1 }],
      [{ lineKey: GUINNESS, packs: -1 }, { lineKey: BEST, packs: 1 }], [], "all",
      [{ lineKey: GUINNESS, packs: 3 }, { lineKey: BEST, packs: 1 }, { lineKey: "mild|9 gal firkin", packs: 1 }]]) {
      expect((await patch({ id, revision: 2, received })).status).toBe(400);
    }
    expect(await onHand()).toEqual({ Guinness: 4, "Tidewater Best": 15 });

    // Two of the three kegs arrive, and the firkin does not.
    const arrived = [{ lineKey: GUINNESS, packs: 2 }, { lineKey: BEST, packs: 0 }];
    expect((await patch({ id, revision: 2, received: arrived })).status).toBe(200);
    expect(await onHand()).toEqual({ Guinness: 24, "Tidewater Best": 15 });
    expect((await read()).orders).toMatchObject([{ status: "received", revision: 3, closedAt: expect.any(String), lines: [{ received: 2 }, { received: 0 }] }]);
    const [guinnessLine, bestLine] = await pubStockStore().read(PUB);
    expect(await pubStockStore().moves(guinnessLine!.id, 5)).toMatchObject([{ kind: "delivery", tenths: 20, orderId: id }, { kind: "count", tenths: 4 }]);
    expect(await pubStockStore().moves(bestLine!.id, 5)).toMatchObject([{ kind: "count", tenths: 15 }]);

    // The reply was lost and the phone sends the same receive again: it answers the same, and the stock takes nothing more.
    expect((await patch({ id, revision: 2, received: arrived })).status).toBe(200);
    expect(await onHand()).toEqual({ Guinness: 24, "Tidewater Best": 15 });
    // Receiving twice is impossible: with another amount, at the new revision, and for any other change.
    for (const again of [{ revision: 2, received: [{ lineKey: GUINNESS, packs: 3 }, { lineKey: BEST, packs: 0 }] }, { revision: 3, received: arrived },
      { revision: 3, status: "sent" }, { revision: 3, status: "cancelled" }, { revision: 2, status: "cancelled" }]) {
      expect(await (await patch({ id, ...again })).json()).toMatchObject({ code: "ORDER_CHANGED" });
    }
    expect(await onHand()).toEqual({ Guinness: 24, "Tidewater Best": 15 });
    expect(await pubStockStore().moves(guinnessLine!.id, 5)).toHaveLength(2);

    // The Guinness line becomes another product, so its record starts again and the order's delivery leaves. The order stays received,
    // and no receive books it a second time: the same one answers as before, and any other is refused.
    expect(await pubStockStore().edit(PUB, guinnessLine!.id, { name: "Porter", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false })).toBe("saved");
    expect(await pubStockStore().moves(guinnessLine!.id, 5)).toEqual([]);
    expect((await patch({ id, revision: 2, received: arrived })).status).toBe(200);
    expect(await (await patch({ id, revision: 3, received: arrived })).json()).toMatchObject({ code: "ORDER_CHANGED" });
    expect(await pubStockStore().moves(guinnessLine!.id, 5)).toEqual([]);
    expect((await read()).orders).toMatchObject([{ status: "received", revision: 3 }]);
  });

  it("saves an order sent twice once, and answers a change sent twice the same", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const order = { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 3 }], key: "order-thursday-1" };
    const [first, again] = await Promise.all([send(POST, "POST", order), send(POST, "POST", order)]);
    expect([first.status, again.status]).toEqual([201, 201]);
    const { id } = (await first.json()) as { id: string };
    expect(await again.json()).toEqual({ id });
    expect((await read()).orders).toHaveLength(1);
    // A retry must not turn an order sent on another phone back into a draft.
    expect((await patch({ id, revision: 1, status: "sent" })).status).toBe(200);
    const retry = await send(POST, "POST", { ...order, includeOrder: true });
    expect(await retry.json()).toMatchObject({ id, order: { id, status: "sent", revision: 2 } });
    // An order needs a key that names its attempt.
    for (const bad of [undefined, "short", 12345678, "two words here"]) {
      expect(await (await send(POST, "POST", { ...order, key: bad })).json()).toMatchObject({ code: "INVALID_ORDER" });
    }
    // A second order is a new attempt with its own key.
    expect((await send(POST, "POST", { ...order, key: "order-friday-01" })).status).toBe(201);
    expect((await read()).orders).toHaveLength(2);

    // Sent twice: the second answers the same and the order moves once.
    expect((await patch({ id, revision: 1, status: "sent" })).status).toBe(200);
    expect((await patch({ id, revision: 1, status: "sent" })).status).toBe(200);
    expect((await read()).orders.find((row) => row.id === id)).toMatchObject({ status: "sent", revision: 2 });
    // A revision the database cannot hold is a bad request, not a fault to try again.
    for (const revision of [0, -1, 1.5, 2_147_483_648, 9e15]) {
      const refused = await patch({ id, revision, status: "cancelled" });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "INVALID_REQUEST", retryable: false });
    }
  });

  it("answers a saved order again after one of its stock lines is removed, and never lets a hand move take an order's key", async () => {
    state.caller = "alice";
    const { guinness, best } = await stocked();
    const order = { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 2 }, { id: best, packs: 1 }], key: "order-saturday-1" };
    const first = await send(POST, "POST", order);
    const { id } = (await first.json()) as { id: string };
    // The reply was lost. Before the phone tries again, a member of staff removes one of the order's stock lines.
    expect(await pubStockStore().remove(PUB, best)).toBe(true);
    const again = await send(POST, "POST", order);
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual({ id });
    expect((await read()).orders).toHaveLength(1);
    // A new attempt for a line the list no longer holds is still refused.
    expect((await send(POST, "POST", { ...order, key: "order-saturday-2" })).status).toBe(400);

    // A delivery typed by hand cannot take the key of this order's delivery, so the receive books it.
    const stock = await import("@/app/api/business/stock/route");
    const byHand = await stock.POST(new Request(URL, { method: "POST", body: JSON.stringify({ venueId: PUB, id: guinness, key: GUINNESS, move: { kind: "delivery", tenths: 20, key: `order:${id}` } }) }));
    expect(await byHand.json()).toMatchObject({ code: "INVALID_STOCK_MOVE" });
    expect((await patch({ id, revision: 1, received: [{ lineKey: GUINNESS, packs: 2 }, { lineKey: BEST, packs: 1 }] })).status).toBe(200);
    expect(await onHand()).toEqual({ Guinness: 24 });
    expect(await pubStockStore().moves(guinness, 5)).toMatchObject([{ kind: "delivery", tenths: 20, orderId: id }, { kind: "count", tenths: 4 }]);
  });

  it("delivers to the line of a product the pub uses, and refuses an order that names both lines of one product", async () => {
    // Alice keeps Guinness, counted at 0.4. She stops running the pub, and Dana starts the list again and counts 3.0. Then Alice runs it again too.
    const { guinness: old } = await stocked();
    await revoke("alice", PUB);
    await verify("dana", PUB);
    await pubStockStore().add(PUB, "dana", [{ name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 30, tied: false }]);
    const used = (await pubStockStore().read(PUB))[0]!.id;
    await pubStockStore().count(PUB, "dana", used, GUINNESS, 30);
    await verify("alice", PUB);
    state.caller = "dana";

    const stale = await send(POST, "POST", { venueId: PUB, includeOrder: true, supplier: "North",
      insteadOf: "Fennel & Hart", lines: [{ id: old, packs: 3, lineKey: GUINNESS }] });
    expect(stale.status).toBe(409);
    expect((await read()).orders).toHaveLength(0);
    // An order names a product once. Two lines of one product say why, not that the pub is full.
    const twice = await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: old, packs: 1 }, { id: used, packs: 1 }] });
    expect(twice.status).toBe(400);
    expect(await twice.json()).toMatchObject({ code: "INVALID_ORDER", error: "Two of those lines are the same product. Order it once." });

    // Two kegs arrive. They land on the line counted last, not on the older line.
    const { id } = (await (await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: old, packs: 2 }] })).json()) as { id: string };
    expect((await patch({ id, revision: 1, received: [{ lineKey: GUINNESS, packs: 2 }] })).status).toBe(200);
    const held = Object.fromEntries((await pubStockStore().read(PUB)).filter((line) => line.name === "Guinness").map((line) => [line.id, line.onHandTenths]));
    expect(held).toEqual({ [old]: 4, [used]: 50 });
  });

  it("keeps several orders at once, cancels one, and holds a pub at its limit of open orders", async () => {
    state.caller = "alice";
    const { guinness, best } = await stocked();
    const order = async (supplier: string | null, lines: unknown) => send(POST, "POST", { venueId: PUB, supplier, lines });
    const first = ((await (await order("Fennel & Hart", [{ id: guinness, packs: 3 }])).json()) as { id: string }).id;
    // The landlord's lines are an order with no supplier.
    expect((await order(null, [{ id: best, packs: 1 }])).status).toBe(201);

    for (const [supplier, lines] of [["", [{ id: guinness, packs: 1 }]], [7, [{ id: guinness, packs: 1 }]], ["Fennel & Hart", []],
      ["Fennel & Hart", [{ id: guinness, packs: 0 }]], ["Fennel & Hart", [{ id: guinness, packs: 1.5 }]], ["Fennel & Hart", [{ id: guinness, packs: 1000 }]],
      ["Fennel & Hart", [{ id: guinness, packs: 1 }, { id: guinness, packs: 2 }]], ["Fennel & Hart", [{ id: "a3330000-0000-4000-8000-00000000000f", packs: 1 }]],
      ["Fennel & Hart", "all"]] as const) {
      expect(await (await order(supplier as string, lines)).json()).toMatchObject({ code: "INVALID_ORDER" });
    }
    for (const bad of [{ id: first, revision: 1, status: "cancelled", received: [{ lineKey: GUINNESS, packs: 1 }] },
      { id: first, revision: 1, status: "received" }, { id: first, revision: 1, status: "draft" }, { id: first, revision: 1 }]) {
      expect(await (await patch(bad)).json()).toMatchObject({ code: "INVALID_ORDER" });
    }
    for (const bad of [{ id: first, status: "sent" }, { id: first, revision: "1", status: "sent" }, { id: "order-1", revision: 1, status: "sent" },
      { id: "a3330000-0000-4000-8000-00000000000f", revision: 1, status: "sent" }]) {
      expect(await (await patch(bad)).json()).toMatchObject({ code: "INVALID_REQUEST" });
    }

    expect((await patch({ id: first, revision: 1, status: "cancelled" })).status).toBe(200);
    expect((await read()).orders.map((row) => `${row.supplier}:${row.status}`)).toEqual(["null:draft", "Fennel & Hart:cancelled"]);
    expect(await onHand()).toEqual({ Guinness: 4, "Tidewater Best": 15 });

    const line = { lineKey: GUINNESS, name: "Guinness", pack: "11 gal keg", ordered: 1 };
    for (let open = 1; open < SUPPLIER_ORDERS_OPEN_MAX; open += 1) expect(await pubOrdersStore().create(PUB, "alice", "Fennel & Hart", [line], key())).toEqual(expect.any(String));
    expect(await pubOrdersStore().create(PUB, "alice", "Fennel & Hart", [line], key())).toBeNull();
    expect(await (await order("Fennel & Hart", [{ id: guinness, packs: 1 }])).json()).toMatchObject({ code: "ORDERS_FULL" });
    const held = (await read()).orders;
    expect(held.filter((row) => row.status === "draft")).toHaveLength(SUPPLIER_ORDERS_OPEN_MAX);
    // A draft may be received as it is: the pub phoned the order in and never marked it sent. Closing one makes room for one more.
    const phoned = held.find((row) => row.supplier !== null)!;
    expect((await patch({ id: phoned.id, revision: 1, received: [{ lineKey: GUINNESS, packs: 1 }] })).status).toBe(200);
    expect(await onHand()).toMatchObject({ Guinness: 14 });
    expect((await order("Fennel & Hart", [{ id: guinness, packs: 1 }])).status).toBe(201);
  });

  it("returns the saved status even when a retry is older than the recent orders list", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const body = { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 3 }], key: key() };
    const store = pubOrdersStore();
    const { id } = await (await send(POST, "POST", body)).json();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-01"));
      expect(await store.move(PUB, "alice", id, "cancelled", 1)).toBe("saved");
    } finally { vi.useRealTimers(); }
    const line = { lineKey: GUINNESS, name: "Guinness", pack: "11 gal keg", ordered: 1 };
    for (let i = 0; i < SUPPLIER_ORDERS_CLOSED_SHOWN; i++) {
      const next = await store.create(PUB, "alice", "North", [line], key());
      expect(await store.move(PUB, "alice", next!, "cancelled", 1)).toBe("saved");
    }
    expect((await read()).orders.some((row) => row.id === id)).toBe(false);
    expect(await (await send(POST, "POST", { ...body, includeOrder: true })).json())
      .toMatchObject({ id, order: { id, status: "cancelled" } });
  });

  it("shows a later operator of the same pub none of the earlier operator's orders", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    const { id } = (await (await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 3 }] })).json()) as { id: string };

    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const fresh = await GET(new Request(`${URL}?venueId=${PUB}`));
    expect(await fresh.clone().text()).not.toMatch(/Guinness|Fennel/);
    expect(await fresh.json()).toEqual({ ready: true, orders: [] });
    expect((await patch({ id, revision: 1, status: "cancelled" })).status).toBe(400);
    expect((await patch({ id, revision: 1, received: [{ lineKey: GUINNESS, packs: 3 }] })).status).toBe(400);

    await revoke("carol", PUB);
    await verify("alice", PUB);
    state.caller = "alice";
    expect((await read()).orders).toMatchObject([{ id, status: "draft", revision: 1 }]);
  });

  it("reads as not ready, without an error, until the orders table exists", async () => {
    state.caller = "alice";
    const { guinness } = await stocked();
    vi.spyOn(pubOrdersStore(), "list").mockRejectedValue(new Error("Could not find the table 'public.pub_supplier_orders' in the schema cache"));
    vi.spyOn(pubOrdersStore(), "create").mockRejectedValue(Object.assign(new Error("Could not find the function public.add_pub_supplier_order"), { code: "PGRST202" }));
    const response = await GET(new Request(`${URL}?venueId=${PUB}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ready: false, orders: [] });
    const refused = await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines: [{ id: guinness, packs: 3 }] });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "ORDERS_NOT_READY" });
  });
});

it("does not order a different product under a reused stock ID", async () => {
  state.caller = "alice";
  const { guinness } = await stocked();
  const lines = [{ id: guinness, lineKey: BEST, packs: 2 }];
  expect((await send(POST, "POST", { venueId: PUB, supplier: "Fennel & Hart", lines })).status).toBe(409);
  expect((await read()).orders).toEqual([]);
});

it("keeps supplier prices private and allows a different supplier only for an untied draft that has not changed", async () => {
  const { guinness } = await stocked();
  const line = { product: "Guinness", supplier: "North", pack: "11 gal keg", quantity: 2, costPence: 26000, invoiceDate: "2026-11-02" };
  await pubCostsStore().addLines(PUB, "alice", [
    line, { ...line, costPence: 40000, invoiceDate: "2026-11-01" },
    { ...line, pack: "keg" }, { ...line, pack: "24 x 330 ml x 2" },
  ]);
  const compare = () => GET(new Request(`${URL}?venueId=${PUB}&compare=1`));
  state.caller = "bob";
  expect((await compare()).status).toBe(403);
  state.caller = "alice";
  expect(await (await compare()).json()).toEqual({ prices: [
    { key: GUINNESS, supplier: "North", quantity: 2, costPence: 26000, invoiceDate: "2026-11-02" },
  ] });
  const order = { venueId: PUB, supplier: "North", insteadOf: "Fennel & Hart", lines: [{ id: guinness, packs: 3, lineKey: GUINNESS }] };
  expect((await send(POST, "POST", { ...order, insteadOf: "Old supplier" })).status).toBe(409);
  expect((await send(POST, "POST", order)).status).toBe(201);
  expect((await read()).orders[0]?.supplier).toBe("North");
  await pubStockStore().edit(PUB, guinness, { name: "Guinness", pack: "11 gal keg", parTenths: 30, supplier: "Fennel & Hart", tied: true });
  expect((await send(POST, "POST", order)).status).toBe(409);
  expect((await send(POST, "POST", { ...order, lines: [{ id: guinness, packs: 1 }] })).ok).toBe(false);
  expect((await read()).orders).toHaveLength(1);
});

it("rechecks the shortage before saving a comparison and replays only the original attempt", async () => {
  state.caller = "alice";
  const { guinness } = await stocked();
  const stock = pubStockStore();
  const draft = { venueId: PUB, supplier: "North", insteadOf: "Fennel & Hart", includeOrder: true, key: key(),
    lines: [{ id: guinness, packs: 2, lineKey: GUINNESS }] };
  await stock.count(PUB, "alice", guinness, GUINNESS, 30);
  expect((await send(POST, "POST", draft)).status).toBe(409);
  const previousClient = { venueId: PUB, supplier: "Fennel & Hart", lines: draft.lines };
  expect((await send(POST, "POST", previousClient)).status).toBe(409);
  expect((await read()).orders).toHaveLength(0);
  await stock.count(PUB, "alice", guinness, GUINNESS, 10);
  const requests = [draft, { ...draft, key: key() }];
  const results = await Promise.all(requests.map((request) => send(POST, "POST", request)));
  expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
  const saved = results.findIndex((response) => response.status === 201);
  const id = (await results[saved]!.json()).id;
  await stock.count(PUB, "alice", guinness, GUINNESS, 30);
  expect((await read()).orders).toHaveLength(1);
  expect(await (await send(POST, "POST", requests[saved]!)).json()).toMatchObject({ id });
});

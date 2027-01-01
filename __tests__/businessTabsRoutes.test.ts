// A pub's tabs: only its operator and accepted staff can serve them. Many stay
// open at once, a change from a stale phone loses nothing, an attempt that
// arrives twice is written once, and a pub with no tabs table yet reads as not
// ready.

import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  caller: null as string | null,
  /** The pub's price list, in pounds by drink and serving. Null is a list that cannot be read. */
  listed: null as Record<string, number> | null,
}));
vi.mock("@/lib/businessPrices.server", () => ({
  readBusinessPrices: async () => {
    if (!state.listed) throw new Error("menu unavailable");
    return { drinks: Object.entries(state.listed).map(([field, price]) => ({ field, price })), sent: [] };
  },
}));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));

import { GET as prices } from "@/app/api/business/prices/route";
import { GET as listPubs, POST as changeStaff } from "@/app/api/business/pubs/route";
import { GET as readStock, PATCH as countStock, DELETE as dropStock } from "@/app/api/business/stock/route";
import { GET as summary } from "@/app/api/business/summary/route";
import { profileStore } from "@/lib/profileStore";
import { GET, PATCH, POST } from "@/app/api/business/tabs/route";
import * as menu from "@/lib/businessPrices.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { pubStaffStore } from "@/lib/pubStaffStore";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { setSocialMemoryBlock } from "@/lib/socialBlockMemory";
import { TABS_OPEN_MAX, type BusinessTabs } from "@/lib/pubTabs";
import { __resetPubTabs, pubTabsStore } from "@/lib/pubTabsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const URL = "https://pubmaxxing.com/api/business/tabs";
const GUINNESS = { field: "Guinness, pint", name: "Guinness", quantity: 2, unitPence: 620 };
const WINE = { field: "House red, 175 ml", name: "House red", quantity: 1, unitPence: 750 };
type Tab = BusinessTabs["open"][number];

async function verify(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(filed.id, "verified", filed.createdAt);
}
async function revoke(accountId: string, venueId: string) {
  const claim = (await venueOperatorsStore().getForAccountVenue(accountId, venueId))!;
  expect(await venueOperatorsStore().setState(claim.id, "revoked", claim.createdAt)).toBe(true);
}
const grants = new Map<string, string>();
function headers() {
  const id = grants.get(state.caller ?? "");
  return id ? { "x-pub-shift": id } : undefined;
}
const read = (venueId: string) => GET(new Request(`${URL}?venueId=${venueId}`, { headers: headers() }));
const tabs = async (venueId = PUB) => await (await read(venueId)).json() as BusinessTabs;
/** Sends one attempt. A body that names no key gets a new one, as a phone makes for each attempt. */
const send = (handler: (request: Request) => Promise<Response>, method: string, body: Record<string, unknown>) =>
  handler(new Request(URL, { method, headers: headers(), body: JSON.stringify({ key: randomUUID(), ...body }) }));
const open = async (label: string, venueId = PUB) => (await (await send(POST, "POST", { venueId, label })).json() as { tab: Tab }).tab;
const change = (tab: Pick<Tab, "id" | "revision">, asked: Record<string, unknown>, venueId = PUB, key: string = randomUUID()) =>
  send(PATCH, "PATCH", { venueId, key, id: tab.id, revision: tab.revision, change: asked });
const changed = async (tab: Pick<Tab, "id" | "revision">, asked: Record<string, unknown>, key?: string) => {
  const response = await change(tab, asked, PUB, key);
  expect(response.status).toBe(200);
  return (await response.json() as { tab: Tab }).tab;
};

beforeEach(async () => {
  grants.clear();
  state.caller = null;
  state.listed = { [GUINNESS.field]: 6.2, [WINE.field]: 7.5 };
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubTabs();
  __resetPubCosts();
  __resetPubStock();
  await verify("alice", PUB);
  await verify("bob", RIVAL);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a pub's tabs", () => {
  it("answers everyone but the pub's operator alike, and gives a rival nothing", async () => {
    state.caller = "alice";
    const tab = await changed(await open("Table 4"), { type: "add", lines: [GUINNESS] });

    const attempts = (venueId: string) => [
      () => read(venueId), () => send(POST, "POST", { venueId, label: "Bar" }),
      () => change(tab, { type: "add", lines: [WINE] }, venueId), () => change(tab, { type: "void" }, venueId),
    ];
    state.caller = null;
    for (const attempt of attempts(PUB)) expect((await attempt()).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) {
      for (const attempt of attempts(venueId)) {
        const response = await attempt();
        expect(response.status).toBe(403);
        expect(await response.text()).not.toMatch(/Guinness|Table 4/);
      }
    }
    // Bob holds Alice's tab id and still cannot read or touch it through his own pub. It answers like an id that names nothing.
    for (const id of [tab.id, "b3410000-0000-4000-8000-000000000009"]) {
      const response = await change({ id, revision: tab.revision }, { type: "void" }, RIVAL);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toMatch(/Guinness|Table 4/);
    }
    expect(await tabs(RIVAL)).toMatchObject({ ready: true, open: [], closed: [] });
    state.caller = "alice";
    expect((await tabs()).open).toEqual([tab]);
  });

  it("keeps many tabs open at once, takes rounds on each, and totals the night from the closed ones", async () => {
    state.caller = "alice";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T21:00:00.000Z") });
    await verify("staff", PUB);
    let four = await open("Table 4");
    let bar = await open("  Bar ");
    const garden = await open("Garden");
    expect(four).toMatchObject({ label: "Table 4", status: "open", lines: [], revision: 0, totalPence: 0, closedAt: null });
    expect(bar.label).toBe("Bar");

    four = await changed(four, { type: "add", lines: [GUINNESS, WINE] });
    // Another member of staff takes the next round on the same tab.
    state.caller = "staff";
    four = await changed(four, { type: "add", lines: [{ ...GUINNESS, quantity: 3 }] });
    bar = await changed(bar, { type: "add", lines: [{ ...WINE, quantity: 5 }] });
    bar = await changed(bar, { type: "quantity", line: 0, quantity: 4 });
    four = await changed(four, { type: "remove", line: 1 });
    expect(four).toMatchObject({ revision: 3, lines: [{ ...GUINNESS, quantity: 5 }], totalPence: 3100 });
    expect((await tabs()).open.map((tab) => [tab.label, tab.totalPence])).toEqual([["Table 4", 3100], ["Bar", 3000], ["Garden", 0]]);
    expect((await tabs()).closed).toEqual([]);

    const voided = await changed(await changed(garden, { type: "add", lines: [GUINNESS] }), { type: "void" });
    expect(voided).toMatchObject({ status: "void", closedAt: expect.any(String) });
    four = await changed(four, { type: "close" });
    vi.setSystemTime(new Date("2026-12-27T21:05:00.000Z"));
    bar = await changed(bar, { type: "close" });
    // The newest closed tab comes first.
    expect(await tabs()).toEqual({
      ready: true,
      currency: "GBP",
      open: [],
      closed: [bar, four],
    });
    // The bar's screen asks for the open tabs only, on a timer. No closed tab is read for it.
    const reads = vi.spyOn(pubTabsStore(), "read");
    expect(await (await GET(new Request(`${URL}?venueId=${PUB}&tabs=open`))).json()).toEqual({ ...await tabs(), closed: [] });
    expect(reads.mock.calls.map(([, since]) => since)).toEqual([null, expect.any(String)]);
  });

  it("tells the second of two phones that the tab changed, hands it the tab as it stands and writes nothing", async () => {
    state.caller = "alice";
    const seen = await open("Table 4");
    const first = await changed(seen, { type: "add", lines: [GUINNESS] });

    const late = await change(seen, { type: "add", lines: [WINE] });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ code: "TAB_CHANGED", details: { tab: first } });
    expect((await tabs()).open).toEqual([first]);
    // The late phone sends its round again on the tab it was handed, and both rounds are kept.
    const both = await changed(first, { type: "add", lines: [WINE] });
    expect(both.lines).toEqual([GUINNESS, WINE]);

    // Two phones send on one revision at the same instant: one round is written and the other phone is told.
    const [quick, slow] = await Promise.all([change(both, { type: "add", lines: [GUINNESS] }), change(both, { type: "add", lines: [WINE] })]);
    expect([quick.status, slow.status].sort()).toEqual([200, 409]);
    const kept = (await tabs()).open[0]!;
    const round = quick.status === 200 ? GUINNESS : WINE;
    expect(kept).toMatchObject({ revision: both.revision + 1, totalPence: both.totalPence + round.unitPence * round.quantity });

    const closed = await changed(kept, { type: "close" });
    for (const asked of [{ type: "add", lines: [WINE] }, { type: "void" }, { type: "close" }]) {
      const response = await change(closed, asked);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ details: { tab: closed } });
    }
  });

  it("prices a round from the pub's own list, and writes none at a price the list does not hold", async () => {
    state.caller = "alice";
    const first = randomUUID();
    const one = await changed(await open("Table 4"), { type: "add", lines: [GUINNESS] }, first);
    // Happy hour ends. A phone that still shows the old price sends a round, from the list or from "one more".
    state.listed = { [GUINNESS.field]: 6.5 };
    for (const asked of [{ type: "add", lines: [GUINNESS, WINE] }, { type: "quantity", line: 0, quantity: 3 }]) {
      const response = await change(one, asked);
      expect(response.status).toBe(asked.type === "add" ? 409 : 400);
      if (asked.type === "add") {
        expect(await response.json()).toMatchObject({
          code: "PRICE_CHANGED",
          details: { prices: [{ field: GUINNESS.field, unitPence: 650 }, { field: WINE.field, unitPence: null }] },
        });
      }
    }
    expect((await tabs()).open).toEqual([one]);
    // The person agrees to the new price. The tab holds the drink at both, as two lines.
    const two = await changed(one, { type: "add", lines: [{ ...GUINNESS, unitPence: 650 }] });
    expect(two).toMatchObject({ lines: [GUINNESS, { ...GUINNESS, unitPence: 650 }], totalPence: 2540 });
    // The first round was saved before the price moved. Its attempt again answers the tab, and asks nothing.
    expect(await changed({ id: one.id, revision: 0 }, { type: "add", lines: [GUINNESS] }, first)).toEqual(two);
    // A drink comes off at the price it went on, whatever the list says now.
    expect((await changed(two, { type: "quantity", line: 0, quantity: 1 })).totalPence).toBe(1920);

    // A list that cannot be read prices no round. Taking a drink off needs no price.
    state.listed = null;
    const three = (await tabs()).open[0]!;
    expect((await change(three, { type: "add", lines: [{ ...GUINNESS, unitPence: 650 }] })).status).toBe(503);
    expect((await tabs()).open).toEqual([three]);
    expect((await changed(three, { type: "remove", line: 0 })).lines).toEqual([{ ...GUINNESS, unitPence: 650 }]);
  });

  it("writes an attempt that arrives twice once, whatever another phone did between the two sends", async () => {
    state.caller = "alice";
    await verify("staff", PUB);
    // The reply to the open is lost, and the phone asks again with the same key.
    const opening = randomUUID();
    // The phone does not wait for the first reply: both sends are out at the same instant.
    const sent = (key: string) => send(POST, "POST", { venueId: PUB, key, label: "Table 4" });
    const [first, second] = await Promise.all([sent(opening), sent(opening.toUpperCase())]);
    expect([first.status, second.status]).toEqual([201, 201]);
    const seen = (await first.json() as { tab: Tab }).tab;
    expect((await second.json() as { tab: Tab }).tab).toEqual(seen);
    expect((await tabs()).open).toEqual([seen]);

    // A round goes on and its reply is lost. Another member of staff adds wine. Then the first phone sends its round again.
    const round = randomUUID();
    await changed(seen, { type: "add", lines: [GUINNESS] }, round);
    state.caller = "staff";
    const both = await changed({ id: seen.id, revision: 1 }, { type: "add", lines: [WINE] });
    state.caller = "alice";
    expect(await changed(seen, { type: "add", lines: [GUINNESS] }, round)).toEqual(both);
    expect((await tabs()).open).toEqual([{ ...both, revision: 2, lines: [GUINNESS, WINE], totalPence: 1990 }]);

    // A change that lost to another phone took nothing. The phone sends the same round, with the same key, on the tab it was handed.
    const lost = randomUUID();
    expect((await change(seen, { type: "add", lines: [WINE] }, PUB, lost)).status).toBe(409);
    const three = await changed(both, { type: "add", lines: [WINE] }, lost);
    expect(three.lines).toEqual([GUINNESS, { ...WINE, quantity: 2 }]);

    // A close that arrives twice closes once. The repeat answers the closed tab, not "no longer open", and the night counts it once.
    const closing = randomUUID();
    const closed = await changed(three, { type: "close" }, closing);
    expect(await changed(three, { type: "close" }, closing)).toEqual(closed);
    expect((await tabs()).closed.map((tab) => tab.totalPence)).toEqual([2740]);

    // An attempt with no key, or a key that is not a uuid, is refused before anything is written.
    for (const key of [undefined, "", "table-4", 7, null]) {
      for (const sent of [send(POST, "POST", { venueId: PUB, key, label: "Bar" }), send(PATCH, "PATCH", { venueId: PUB, key, id: seen.id, revision: 0, change: { type: "void" } })]) {
        const refused = await sent;
        expect(refused.status).toBe(400);
        expect(await refused.json()).toMatchObject({ code: "INVALID_TAB_KEY" });
      }
    }
    expect(await tabs()).toMatchObject({ open: [], closed: [closed] });
  });

  it("refuses a tab with no place, a change it cannot read, the close of a tab with no drinks and a tab past the limit", async () => {
    state.caller = "alice";
    for (const label of ["", "   ", 4, undefined]) expect(await (await send(POST, "POST", { venueId: PUB, label })).json()).toMatchObject({ code: "INVALID_TAB_LABEL" });
    const tab = await open("Table 4, by the window and the fire");
    expect(tab.label).toBe("Table 4, by the window a");
    for (const body of [{ revision: 0, change: { type: "reopen" } }, { change: { type: "close" } }, { revision: -1, change: { type: "close" } },
      { revision: 0, change: { type: "add", lines: [{ ...GUINNESS, unitPence: 6.2 }] } }, { revision: 0, change: { type: "remove", line: 0 } },
      // A tab with no drinks does not close, whatever the screen sent.
      { revision: 0, change: { type: "close" } }]) {
      expect(await (await send(PATCH, "PATCH", { venueId: PUB, id: tab.id, ...body })).json()).toMatchObject({ code: "INVALID_TAB_CHANGE" });
    }
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: "table-4", revision: 0, change: { type: "close" } })).status).toBe(404);
    expect((await tabs()).open).toEqual([tab]);

    for (let at = 1; at < TABS_OPEN_MAX; at += 1) await pubTabsStore().open(PUB, "alice", `Table ${at}`, randomUUID());
    expect(await (await send(POST, "POST", { venueId: PUB, label: "One more" })).json()).toMatchObject({ code: "TABS_FULL" });
    // A closed tab leaves room for the next one.
    await changed(await changed(tab, { type: "add", lines: [GUINNESS] }), { type: "close" });
    expect((await send(POST, "POST", { venueId: PUB, label: "One more" })).status).toBe(201);
    expect((await tabs()).open).toHaveLength(TABS_OPEN_MAX);
  });

  it("takes a round out of the pub's stock when it goes on, puts back what comes off, and books nothing on a close, a repeat or a refusal", async () => {
    state.caller = "alice";
    const keg = "guinness|11 gal keg";
    await pubStockStore().add(PUB, "alice", [{ name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false }]);
    const line = (await pubStockStore().read(PUB))[0]!.id;
    await pubStockStore().count(PUB, "alice", line, keg, 100);
    await pubCostsStore().linkDrink(PUB, "alice", GUINNESS.field, keg);
    /** The line's moves since its count, oldest first. One pint is 0.113636 tenths of the keg: no draught loss is in a sale. */
    const moves = async () => (await pubStockStore().moves(line, 50)).filter((move) => move.kind !== "count").map((move) => `${move.kind}:${move.tenths}`).reverse();

    const round = randomUUID();
    const tab = await changed(await open("Table 4"), { type: "add", lines: [{ ...GUINNESS, quantity: 20 }, WINE] }, round);
    expect(await moves()).toEqual(["sale:-2.27272"]);
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ countTenths: 100, onHandTenths: 98 });
    // The reply was lost and the phone sends the round again. A round at a price the list does not hold is refused. Neither books a drink.
    expect((await change({ id: tab.id, revision: 0 }, { type: "add", lines: [{ ...GUINNESS, quantity: 20 }, WINE] }, PUB, round)).status).toBe(200);
    expect((await change(tab, { type: "add", lines: [{ ...GUINNESS, unitPence: 600 }] })).status).toBe(409);
    expect(await moves()).toEqual(["sale:-2.27272"]);
    // Six of the twenty come off: six pints go back. Then the wine, which no stock line holds, comes off and moves nothing.
    const fewer = await changed(tab, { type: "quantity", line: 0, quantity: 14 });
    expect(await moves()).toEqual(["sale:-2.27272", "sale:0.681816"]);
    const beer = await changed(fewer, { type: "remove", line: 1 });
    // The close books nothing: its drinks left the stock when they went on.
    await changed(beer, { type: "close" });
    expect(await moves()).toEqual(["sale:-2.27272", "sale:0.681816"]);

    // A void puts back every drink of the tab.
    const bar = await changed(await open("Bar"), { type: "add", lines: [GUINNESS] });
    const more = await changed(bar, { type: "add", lines: [{ ...GUINNESS, quantity: 3 }] });
    await changed(more, { type: "void" });
    expect((await moves()).slice(2)).toEqual(["sale:-0.227272", "sale:-0.340908", "sale:0.56818"]);
    // Before the pub's recipes can be read (migration 0343), a round goes on the tab and books nothing.
    const pours = await pubCostsStore().pours(PUB);
    const recipes = vi.spyOn(pubCostsStore(), "pours").mockResolvedValue({ ...pours, specs: null });
    const dry = await changed(await open("Garden"), { type: "add", lines: [GUINNESS] });
    await changed(dry, { type: "void" });
    expect(await moves()).toHaveLength(5);
    // SERVING WINS. The recipes cannot be read at all: the round is saved all the same, and books nothing.
    recipes.mockRejectedValue(new Error("recipes unavailable"));
    const served = await changed(await open("Snug"), { type: "add", lines: [GUINNESS] });
    expect(await moves()).toHaveLength(5);
    recipes.mockRestore();
    // The stock record fails on every write: a round, a drink that comes off, a close and a void are each saved.
    const booked = await changed(await open("Yard"), { type: "add", lines: [{ ...GUINNESS, quantity: 3 }] });
    const record = vi.spyOn(pubStockStore(), "move").mockRejectedValue(new Error("stock record unavailable"));
    const again = await changed(served, { type: "add", lines: [GUINNESS] });
    await changed(await changed(again, { type: "quantity", line: 0, quantity: 1 }), { type: "close" });
    expect((await changed(booked, { type: "void" })).status).toBe("void");
    record.mockRestore();
    expect((await moves()).slice(5)).toEqual(["sale:-0.340908"]);
  });

  it("names a drink that came off no stock to an operator who keeps a stock list, until its cost is linked and that product has a stock line", async () => {
    state.caller = "alice";
    const keg = "guinness|11 gal keg";
    const sell = async (tab: Tab) => (await (await change(tab, { type: "add", lines: [GUINNESS] })).json()) as { tab: Tab; notInStock?: unknown[] };
    const still = async () => ((await (await GET(new Request(`http://x/api/business/tabs?venueId=${PUB}&tabs=open&stock=${encodeURIComponent(GUINNESS.field)}`))).json()) as { notInStock?: unknown[] }).notInStock;
    // No stock list, so there is nothing to say.
    const first = await sell(await open("Table 1"));
    expect(first.notInStock).toEqual([]);
    await pubStockStore().add(PUB, "alice", [{ name: "Lager", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false }]);
    const second = await sell(first.tab);
    expect(second.notInStock).toEqual([{ field: GUINNESS.field, why: "no_cost" }]);
    // The round saved and its answer was lost, so the phone sends the same attempt again. It still names the drink.
    const lost = () => change(second.tab, { type: "add", lines: [GUINNESS] }, PUB, attempt);
    const attempt = randomUUID();
    await lost();
    const again = (await (await lost()).json()) as typeof second;
    expect(again.tab.lines).toMatchObject([{ quantity: 6 }]);
    expect(again.notInStock).toEqual(second.notInStock);
    expect(await still()).toEqual(second.notInStock);
    // The stock or the recipes cannot be read. That is no answer, so a line on screen stays.
    for (const broken of [vi.spyOn(pubStockStore(), "read"), vi.spyOn(pubCostsStore(), "pours")]) {
      broken.mockRejectedValue(new Error("unavailable"));
      expect(await still()).toBeUndefined();
      broken.mockRestore();
    }
    // Its cost is linked to a keg that the stock list does not hold, so a round still books nothing.
    await pubCostsStore().linkDrink(PUB, "alice", GUINNESS.field, keg);
    const third = await sell(again.tab);
    expect(third.notInStock).toEqual([{ field: GUINNESS.field, why: "no_line" }]);
    await pubStockStore().add(PUB, "alice", [{ name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false }]);
    expect(await still()).toEqual([]);
    expect((await sell(third.tab)).notInStock).toEqual([]);
  });

  it("gives back what a drink's own round booked, and nothing after a count, a rename or a delete of the stock line", async () => {
    state.caller = "alice";
    const keg = "guinness|11 gal keg";
    const guinness = { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false };
    await pubStockStore().add(PUB, "alice", [guinness]);
    const line = (await pubStockStore().read(PUB))[0]!.id;
    await pubCostsStore().linkDrink(PUB, "alice", GUINNESS.field, keg);
    const onHand = async () => (await pubStockStore().read(PUB)).find((row) => row.id === line || row.name === "Guinness")?.onHandTenths;
    const pints = (quantity: number) => ({ type: "add", lines: [{ ...GUINNESS, quantity }] });
    // Ten pints go on and the cellar is counted. One pint goes on by mistake and comes straight off: that pint goes back, and not a share of eleven.
    let tab = await changed(await open("Table 4"), pints(10));
    await pubStockStore().count(PUB, "alice", line, keg, 50);
    tab = await changed(await changed(tab, pints(1)), { type: "quantity", line: 0, quantity: 10 });
    const sinceCount = async () => (await pubStockStore().moves(line, 2)).map((move) => `${move.kind}:${move.tenths}`).reverse();
    expect(await sinceCount()).toEqual(["sale:-0.113636", "sale:0.113636"]);
    // The line leaves the tab. The count holds its ten pints, so nothing more goes back.
    tab = await changed(tab, { type: "remove", line: 0 });
    expect(await onHand()).toBe(50);
    expect(await sinceCount()).toEqual(["sale:-0.113636", "sale:0.113636"]);
    // The stock line becomes another product while the tab holds pints from it. They put nothing back on it.
    tab = await changed(tab, pints(4));
    expect(await pubStockStore().edit(PUB, line, { ...guinness, name: "Lager" })).toBe("saved");
    await pubStockStore().count(PUB, "alice", line, "lager|11 gal keg", 30);
    tab = await changed(tab, { type: "quantity", line: 0, quantity: 2 });
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ name: "Lager", onHandTenths: 30 });
    // The pub removes that line and keeps the product again as a new one. The pints from before it put nothing back there either.
    await pubStockStore().remove(PUB, line);
    await pubStockStore().add(PUB, "alice", [guinness]);
    const again = (await pubStockStore().read(PUB))[0]!.id;
    await pubStockStore().count(PUB, "alice", again, keg, 40);
    await changed(tab, { type: "void" });
    expect((await pubStockStore().read(PUB))[0]).toMatchObject({ name: "Guinness", onHandTenths: 40 });
    expect(await pubStockStore().moves(again, 5)).toHaveLength(1);
  });

  it("counts a tab in the night it closed, which runs past midnight to 05:00", async () => {
    state.caller = "alice";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T23:30:00.000Z") });
    await changed(await changed(await open("Table 4"), { type: "add", lines: [GUINNESS] }), { type: "close" });
    const late = await open("Bar");
    vi.setSystemTime(new Date("2026-12-28T01:00:00.000Z"));
    expect((await tabs()).closed.map((tab) => tab.totalPence)).toEqual([1240]);
    vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
    // The next day starts from nothing sold. A tab left open is still there.
    expect(await tabs()).toMatchObject({ open: [late], closed: [] });
  });

  it("shows a later operator of the same pub none of the earlier operator's tabs, and gives them back when the earlier one returns", async () => {
    state.caller = "alice";
    const tab = await changed(await open("Table 4"), { type: "add", lines: [GUINNESS] });

    await revoke("alice", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const fresh = await read(PUB);
    expect(await fresh.clone().text()).not.toMatch(/Guinness|Table 4/);
    expect(await fresh.json()).toMatchObject({ ready: true, open: [], closed: [] });
    expect((await change(tab, { type: "void" })).status).toBe(404);

    await revoke("carol", PUB);
    await verify("alice", PUB);
    state.caller = "alice";
    expect((await tabs()).open).toEqual([tab]);
  });

  it("reads as not ready, without an error, until the tabs table exists", async () => {
    state.caller = "alice";
    const missing = new Error("Could not find the table 'public.pub_tabs' in the schema cache");
    for (const method of ["read", "change", "open"] as const) vi.spyOn(pubTabsStore(), method).mockRejectedValue(missing);
    const response = await read(PUB);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ready: false, currency: "GBP", open: [], closed: [] });
    for (const sent of [send(POST, "POST", { venueId: PUB, label: "Bar" }), change({ id: "b3410000-0000-4000-8000-000000000009", revision: 0 }, { type: "close" })]) {
      const refused = await sent;
      expect(refused.status).toBe(503);
      expect(await refused.json()).toMatchObject({ code: "TABS_NOT_READY" });
    }
  });
});

describe("a pub gives another account only the work it accepts", () => {
  const staff = (action: string, fields: Record<string, unknown> = {}) =>
    send(changeStaff, "POST", { venueId: PUB, action, ...fields });
  const pubs = async () => (await listPubs(new Request("https://pubmaxxing.com/api/business/pubs"))).json();
  const pubRead = (line?: string) => new Request(`https://pubmaxxing.com/api/business/stock?venueId=${PUB}${line ? "&line=" + line : ""}`, { headers: headers() });
  const join = async (role: string) => {
    const handle = role === "manager" ? "cellarcrew" : "barcrew";
    await profileStore().createOwned(handle, handle);
    state.caller = "alice";
    expect((await staff("invite", { role, handle: handle + "!" })).status).toBe(400);
    expect((await staff("invite", { role, handle })).ok).toBe(true);
    expect((await staff("invite", { role: "manager", handle })).status).toBe(409);
    state.caller = handle;
    const [{ id }] = (await pubs()).shifts;
    expect((await read(PUB)).status).toBe(403);
    state.caller = "bob";
    expect((await staff("accept", { id })).ok).toBe(false);
    expect((await staff("remove", { venueId: RIVAL, id })).ok).toBe(false);
    state.caller = handle;
    expect((await staff("accept", { id, role: "manager" })).ok).toBe(true);
    expect((await pubs()).shifts).toEqual([expect.objectContaining({ role, accepted: true })]);
    grants.set(handle, id);
    return id;
  };

  it.each(["bartender", "manager"])("shows a %s only the drink and price until access ends", async (role) => {
    const listed = { field: GUINNESS.field, price: 6.2 };
    const pending = { field: GUINNESS.field, price: 6.5, status: "pending" as const };
    const operator = { drinks: [{ ...listed, proposedPrice: pending.price }], sent: [pending] };
    vi.spyOn(menu, "readBusinessPrices").mockResolvedValue(operator);
    const readMenu = () => prices(new Request(`https://pubmaxxing.com/api/business/prices?venueId=${PUB}`, { headers: headers() }));
    const id = await join(role);
    expect(await (await readMenu()).json()).toEqual({ drinks: [listed], sent: [] });
    const member = state.caller;
    state.caller = "alice";
    expect(await (await readMenu()).json()).toEqual(operator);
    expect((await staff("remove", { id })).ok).toBe(true);
    state.caller = member;
    expect((await readMenu()).status).toBe(403);
  });

  it("says what was wrong with an invitation, and gives a blocked or suspended account the answer of a handle nobody has", async () => {
    await join("bartender");
    state.caller = "alice";
    const [owner, blocker] = await Promise.all(["alice", "blocker", "colleague"].map((name) => profileStore().createOwned(name, name)));
    await verify("colleague", PUB);
    const invite = async (handle: string) => {
      const response = await staff("invite", { role: "bartender", handle });
      return { status: response.status, body: await response.json() };
    };
    const nobody = await invite("nobody_here");
    setSocialMemoryBlock(blocker!.id, owner!.id, true);
    expect(await invite("blocker")).toEqual(nobody);
    expect(await invite("pubmaxx_smoke")).toEqual(nobody);
    const answers = [nobody, await invite("alice"), await invite("barcrew"), await invite("colleague"), await invite("bar crew")].map((row) => row.body.error);
    expect(answers).toEqual([
      expect.stringContaining("can’t find anyone"), expect.stringContaining("That’s you"), expect.stringContaining("already on your staff list"),
      expect.stringContaining("already run this pub"), expect.stringContaining("only letters, numbers"),
    ]);
    // A private account's work at the pub is not told either.
    await profileStore().update("colleague", { visibility: "private" });
    expect(await invite("colleague")).toEqual(nobody);
    setSocialMemoryBlock(blocker!.id, owner!.id, false);
  });

  it("binds an invitation to one account and pub, and keeps the pub’s tabs after removal", async () => {
    const id = await join("bartender");
    expect((await read(RIVAL)).status).toBe(403);
    expect((await readStock(pubRead())).status).toBe(403);
    expect((await summary(pubRead())).status).toBe(403);
    expect((await staff("invite", { handle: "barcrew", role: "manager" })).status).toBe(403);
    const tab = await changed(await open("Snug"), { type: "add", lines: [GUINNESS] });
    const closed = await changed(tab, { type: "close" });
    expect((await tabs()).closed).toEqual([]);
    expect((await change(closed, { type: "void" })).status).toBe(404);
    state.caller = "alice";
    expect((await staff("remove", { id })).ok).toBe(true);
    expect((await tabs()).closed[0]?.totalPence).toBe(1240);
    state.caller = "barcrew";
    expect((await read(PUB)).status).toBe(403);
    expect((await staff("accept", { id })).ok).toBe(false);
    expect((await send(POST, "POST", { venueId: PUB, label: "Again" })).status).toBe(403);
  });

  it("keeps another operator's grant when the caller loses their claim before removal", async () => {
    const id = await join("manager");
    await verify("bob", PUB);
    state.caller = "bob";
    const store = pubStaffStore();
    const change = store.change;
    vi.spyOn(store, "change").mockImplementationOnce(async (...args) => {
      await revoke("bob", PUB);
      return change(...args);
    });
    expect((await staff("remove", { id })).status).toBe(409);
    state.caller = "cellarcrew";
    expect((await read(PUB)).status).toBe(200);
    state.caller = "alice";
    expect((await staff("remove", { id })).ok).toBe(true);
  });

  it("does not disclose a closed tab when a bartender retries a saved round", async () => {
    await join("bartender");
    const first = await open("Snug");
    const key = randomUUID();
    const pour = { type: "add", lines: [GUINNESS] };
    const round = await changed(first, pour, key);
    state.caller = "alice";
    const next = await changed(round, pour);
    await changed(next, { type: "close" });
    state.caller = "barcrew";
    const replay = await change(first, pour, PUB, key);
    expect(replay.status).toBe(404);
    expect(await replay.text()).not.toContain("Guinness");
    state.caller = "alice";
    expect((await change(first, pour, PUB, key)).status).toBe(200);
  });

  it("refuses a delayed shift write even after the same bartender accepts a new invitation", async () => {
    const id = await join("bartender");
    const delayed = new Request(URL, { method: "POST", headers: headers(),
      body: JSON.stringify({ venueId: PUB, key: randomUUID(), label: "Old shift" }) });
    state.caller = "alice";
    expect((await staff("remove", { id })).ok).toBe(true);
    expect((await staff("invite", { role: "bartender", handle: "barcrew" })).ok).toBe(true);
    state.caller = "barcrew";
    const [replacement] = (await pubs()).shifts;
    expect((await staff("accept", { id: replacement.id })).ok).toBe(true);
    expect((await POST(delayed)).status).toBe(403);
    expect((await GET(new Request(URL + "?venueId=" + PUB))).status).toBe(403);
    grants.set("barcrew", replacement.id);
    expect((await tabs()).open).toEqual([]);
    expect((await open("New shift")).label).toBe("New shift");
  });

  it("withholds operator history if access ends during a tab read", async () => {
    state.caller = "alice";
    await changed(await changed(await open("Window"), { type: "add", lines: [GUINNESS] }), { type: "close" });
    const store = pubTabsStore();
    const load = store.read;
    vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
      const rows = await load(...args);
      await revoke("alice", PUB);
      return rows;
    });
    const result = await read(PUB);
    expect(result.status).toBe(403);
    expect(await result.text()).not.toContain("Window");
  });

  it("withholds the roster if the operator loses access while handles load", async () => {
    await join("manager");
    state.caller = "alice";
    const store = pubStaffStore();
    const handles = store.handles;
    vi.spyOn(store, "handles").mockImplementationOnce(async (accounts) => {
      await revoke("alice", PUB);
      return handles(accounts);
    });
    const result = await listPubs(new Request("https://pubmaxxing.com/api/business/pubs?staff=" + PUB));
    expect(result.status).toBe(403);
    expect(await result.text()).not.toContain("cellarcrew");
  });

  it("withholds the stock read if the manager loses the exact grant while the count loads", async () => {
    await pubStockStore().add(PUB, "alice", [{ name: "PrivateAle", pack: "keg", supplier: "Brewer", parTenths: 20, tied: false }]);
    const id = await join("manager");
    const store = pubStockStore();
    const load = store.read;
    vi.spyOn(store, "read").mockImplementationOnce(async (venueId) => {
      expect(await pubStaffStore().change(PUB, "alice", "remove", id)).toBe(true);
      return load(venueId);
    });
    const result = await readStock(pubRead());
    expect(result.status).toBe(403);
    expect(await result.text()).not.toContain("PrivateAle");
  });

  it("lets a manager count, but never delete or see suppliers, and ends access when the granting operator leaves", async () => {
    await pubStockStore().add(PUB, "alice", [{ name: "Ale", pack: "11 gal keg", supplier: "Private Co", parTenths: 30, tied: false }]);
    const line = (await pubStockStore().read(PUB))[0]!;
    await join("manager");
    const list = await readStock(pubRead());
    expect(list.status).toBe(200);
    expect(await list.text()).not.toContain("Private Co");
    const count = await send(countStock, "PATCH", { venueId: PUB, id: line.id, key: "ale|11 gal keg", countTenths: 12, seen: 0, attempt: "count:abcdefgh" });
    expect(count.status).toBe(200);
    expect(await count.text()).not.toContain("Private Co");
    expect((await pubStockStore().read(PUB))[0]?.countTenths).toBe(12);
    expect((await send(dropStock, "DELETE", { venueId: PUB, id: line.id })).status).toBe(403);
    expect((await send(countStock, "PATCH", { venueId: PUB, id: line.id, line })).status).toBe(403);
    expect((await readStock(pubRead(line.id))).status).toBe(403);
    const stale = await send(countStock, "PATCH", { venueId: PUB, id: line.id, key: "ale|11 gal keg", countTenths: 15, seen: 0, attempt: "count:abcdefgh2" });
    expect(stale.status).toBe(409);
    expect(await stale.text()).not.toContain("Private Co");
    await revoke("alice", PUB);
    expect((await readStock(pubRead())).status).toBe(403);
    expect((await read(PUB)).status).toBe(403);
  });
});

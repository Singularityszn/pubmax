// A pub's tabs: only its verified operator reads or changes them, many stay
// open at once, a change from a stale phone loses nothing, an attempt that
// arrives twice is written once, a closed tab's sale goes on the stock record
// once, and a pub with no tabs table yet reads as not ready.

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

import { GET, PATCH, POST } from "@/app/api/business/tabs/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { productKey } from "@/lib/pubCosts";
import { __resetPubCosts, pubCostsStore } from "@/lib/pubCostsStore";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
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
const read = (venueId: string) => GET(new Request(`${URL}?venueId=${venueId}`));
const tabs = async (venueId = PUB) => await (await read(venueId)).json() as BusinessTabs;
/** Sends one attempt. A body that names no key gets a new one, as a phone makes for each attempt. */
const send = (handler: (request: Request) => Promise<Response>, method: string, body: Record<string, unknown>) =>
  handler(new Request(URL, { method, body: JSON.stringify({ key: randomUUID(), ...body }) }));
const open = async (label: string, venueId = PUB) => (await (await send(POST, "POST", { venueId, label })).json() as { tab: Tab }).tab;
const change = (tab: Pick<Tab, "id" | "revision">, asked: Record<string, unknown>, venueId = PUB, key: string = randomUUID()) =>
  send(PATCH, "PATCH", { venueId, key, id: tab.id, revision: tab.revision, change: asked });
const changed = async (tab: Pick<Tab, "id" | "revision">, asked: Record<string, unknown>, key?: string) => {
  const response = await change(tab, asked, PUB, key);
  expect(response.status).toBe(200);
  return (await response.json() as { tab: Tab }).tab;
};

beforeEach(async () => {
  state.caller = null;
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
    bar = await changed(bar, { type: "add", lines: [{ ...WINE, quantity: 2 }] });
    bar = await changed(bar, { type: "quantity", line: 0, quantity: 4 });
    four = await changed(four, { type: "remove", line: 1 });
    expect(four).toMatchObject({ revision: 3, lines: [{ ...GUINNESS, quantity: 5 }], totalPence: 3100 });
    expect((await tabs()).open.map((tab) => [tab.label, tab.totalPence])).toEqual([["Table 4", 3100], ["Bar", 3000], ["Garden", 0]]);
    expect((await tabs()).night).toEqual({ tabs: 0, drinks: [], takingsPence: 0 });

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
      night: {
        tabs: 2,
        drinks: [{ field: GUINNESS.field, name: "Guinness", quantity: 5, pence: 3100 }, { field: WINE.field, name: "House red", quantity: 4, pence: 3000 }],
        takingsPence: 6100,
      },
    });
    // The bar's screen asks for the open tabs only. The night still counts every closed one.
    const screen = await (await GET(new Request(`${URL}?venueId=${PUB}&tabs=open`))).json() as BusinessTabs;
    expect(screen).toEqual({ ...await tabs(), closed: [] });
    expect(screen.night.takingsPence).toBe(6100);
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

    const closed = await changed(both, { type: "close" });
    for (const asked of [{ type: "add", lines: [WINE] }, { type: "void" }, { type: "close" }]) {
      const response = await change(closed, asked);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ details: { tab: closed } });
    }
  });

  it("writes an attempt that arrives twice once, whatever another phone did between the two sends", async () => {
    state.caller = "alice";
    await verify("staff", PUB);
    // The reply to the open is lost, and the phone asks again with the same key.
    const opening = randomUUID();
    const first = await send(POST, "POST", { venueId: PUB, key: opening, label: "Table 4" });
    const second = await send(POST, "POST", { venueId: PUB, key: opening.toUpperCase(), label: "Table 4" });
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
    expect((await tabs()).night).toMatchObject({ tabs: 1, takingsPence: 2740 });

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

  it("refuses a tab with no place, a change it cannot read and a tab past the limit", async () => {
    state.caller = "alice";
    for (const label of ["", "   ", 4, undefined]) expect(await (await send(POST, "POST", { venueId: PUB, label })).json()).toMatchObject({ code: "INVALID_TAB_LABEL" });
    const tab = await open("Table 4, by the window and the fire");
    expect(tab.label).toBe("Table 4, by the window a");
    for (const body of [{ revision: 0, change: { type: "reopen" } }, { change: { type: "close" } }, { revision: -1, change: { type: "close" } },
      { revision: 0, change: { type: "add", lines: [{ ...GUINNESS, unitPence: 6.2 }] } }, { revision: 0, change: { type: "remove", line: 0 } }]) {
      expect(await (await send(PATCH, "PATCH", { venueId: PUB, id: tab.id, ...body })).json()).toMatchObject({ code: "INVALID_TAB_CHANGE" });
    }
    expect((await send(PATCH, "PATCH", { venueId: PUB, id: "table-4", revision: 0, change: { type: "close" } })).status).toBe(404);
    expect((await tabs()).open).toEqual([tab]);

    for (let at = 1; at < TABS_OPEN_MAX; at += 1) await pubTabsStore().open(PUB, "alice", `Table ${at}`, randomUUID());
    expect(await (await send(POST, "POST", { venueId: PUB, label: "One more" })).json()).toMatchObject({ code: "TABS_FULL" });
    // A closed tab leaves room for the next one.
    await changed(tab, { type: "close" });
    expect((await send(POST, "POST", { venueId: PUB, label: "One more" })).status).toBe(201);
    expect((await tabs()).open).toHaveLength(TABS_OPEN_MAX);
  });

  it("counts a tab in the night it closed, which runs past midnight to 05:00", async () => {
    state.caller = "alice";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T23:30:00.000Z") });
    await changed(await changed(await open("Table 4"), { type: "add", lines: [GUINNESS] }), { type: "close" });
    const late = await open("Bar");
    vi.setSystemTime(new Date("2026-12-28T01:00:00.000Z"));
    expect((await tabs()).night).toMatchObject({ tabs: 1, takingsPence: 1240 });
    vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
    // The next day starts from nothing sold. A tab left open is still there.
    expect(await tabs()).toMatchObject({ open: [late], closed: [], night: { tabs: 0, takingsPence: 0 } });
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
    expect(await response.json()).toEqual({ ready: false, currency: "GBP", open: [], closed: [], night: { tabs: 0, drinks: [], takingsPence: 0 } });
    for (const sent of [send(POST, "POST", { venueId: PUB, label: "Bar" }), change({ id: "b3410000-0000-4000-8000-000000000009", revision: 0 }, { type: "close" })]) {
      const refused = await sent;
      expect(refused.status).toBe(503);
      expect(await refused.json()).toMatchObject({ code: "TABS_NOT_READY" });
    }
  });
});

describe("a closed tab and the pub's stock", () => {
  const KEG = { name: "Guinness", supplier: "Diageo", pack: "50 L keg", parTenths: 20, tied: false };
  const ROUND = { ...GUINNESS, quantity: 50 };
  /** Fifty pints are 28,400 ml of a keg that gives 47,500 ml after its 5% loss: 5.979 tenths of a keg. */
  const SALE = -5.979;
  /** The pub holds ten kegs and pours its Guinness from them. Answers the id of the stock line. */
  async function stocked(): Promise<string> {
    await pubStockStore().add(PUB, "alice", [KEG]);
    const [line] = await pubStockStore().read(PUB);
    await pubStockStore().count(PUB, "alice", line!.id, 100);
    await pubCostsStore().linkDrink(PUB, "alice", GUINNESS.field, productKey(KEG.name, KEG.pack));
    return line!.id;
  }
  const sales = async (lineId: string) => (await pubStockStore().moves(lineId, 50)).filter((move) => move.kind === "sale").map((move) => move.tenths);
  const round = async (label: string) => await changed(await open(label), { type: "add", lines: [ROUND] });

  it("books each closed tab once, however often the close arrives, and a void books nothing", async () => {
    state.caller = "alice";
    const line = await stocked();
    const first = await round("Table 4");
    const key = randomUUID();
    const closed = await changed(first, { type: "close" }, key);
    expect(closed).not.toHaveProperty("stockDue");
    expect(await sales(line)).toEqual([SALE]);
    // The same close arrives again, and the screen reads the tabs: nothing more is booked.
    expect(await changed(first, { type: "close" }, key)).toEqual(closed);
    expect((await tabs()).closed[0]).toEqual(closed);
    expect(await sales(line)).toEqual([SALE]);

    // A second tab pours the same keg: its sale is its own move. A void tab takes nothing.
    await changed(await round("Bar"), { type: "close" });
    await changed(await round("Garden"), { type: "void" });
    await tabs();
    expect(await sales(line)).toEqual([SALE, SALE]);
    expect((await pubStockStore().read(PUB))[0]!.onHandTenths).toBe(88);
  });

  it("closes the tab when the stock write fails, and the next read finishes the sale once", async () => {
    state.caller = "alice";
    const line = await stocked();
    const tab = await round("Table 4");
    const move = vi.spyOn(pubStockStore(), "move").mockRejectedValueOnce(new Error("the stock record did not answer"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await changed(tab, { type: "close" })).status).toBe("closed");
    expect(await sales(line)).toEqual([]);
    // Staff on another phone read the tabs. That read books the sale, and the reads after it book nothing.
    state.caller = "staff";
    await verify("staff", PUB);
    expect((await tabs()).night.takingsPence).toBe(31_000);
    await tabs();
    expect(await sales(line)).toEqual([SALE]);
    expect(move).toHaveBeenCalledTimes(2);
  });

  it("closes as before for a pub with no stock list or no ingredients table, and does not ask again", async () => {
    state.caller = "alice";
    const move = vi.spyOn(pubStockStore(), "move");
    // No stock list: the record takes the move for no line.
    await pubCostsStore().linkDrink(PUB, "alice", GUINNESS.field, productKey(KEG.name, KEG.pack));
    await changed(await round("Table 4"), { type: "close" });
    await tabs();
    expect(move).toHaveBeenCalledTimes(1);

    // Before migration 0343 the pub's recipes cannot be read in full, so nothing is booked.
    const line = await stocked();
    const costs = await pubCostsStore().read(PUB);
    vi.spyOn(pubCostsStore(), "read").mockResolvedValue({ ...costs, specs: null });
    await changed(await round("Bar"), { type: "close" });
    vi.restoreAllMocks();
    await tabs();
    expect(await sales(line)).toEqual([]);
  });
});

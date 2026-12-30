// A pub's day book through its route: only the pub's verified operator reads it, it holds totals and no person,
// a part that cannot be read says so while the others answer, and a later operator reads none of an earlier one's day.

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

import { GET } from "@/app/api/business/day/route";
import type { DayBook } from "@/lib/dayBook";
import { __resetOperatorProposals, operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetPubStock, pubStockStore } from "@/lib/pubStockStore";
import { changeTab, type TabChange } from "@/lib/pubTabs";
import { __resetPubTabs, pubTabsStore } from "@/lib/pubTabsStore";
import { __resetTableRequests, tableRequestsStore } from "@/lib/tableRequestsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-1yd70c7";
const RIVAL = "venue-eltcmh";
const STOUT = { field: "Stout, pint", name: "Stout, pint", quantity: 4, unitPence: 620 };
const RED = { field: "House red, 175 ml", name: "House red, 175 ml", quantity: 1, unitPence: 750 };

async function verify(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(filed.id, "verified", filed.createdAt);
}
async function revoke(accountId: string, venueId: string) {
  const claim = (await venueOperatorsStore().getForAccountVenue(accountId, venueId))!;
  expect(await venueOperatorsStore().setState(claim.id, "revoked", claim.createdAt)).toBe(true);
}
const read = (venueId: string, day?: string) => GET(new Request(`https://pubmaxxing.com/api/business/day?venueId=${venueId}${day ? `&day=${day}` : ""}`));
const book = async (day?: string) => {
  const response = await read(PUB, day);
  expect(response.status).toBe(200);
  return (await response.json() as { book: DayBook }).book;
};
/** A tab of `accountId`, taken through its changes as the route takes it. */
async function tab(accountId: string, label: string, ...changes: TabChange[]) {
  const opened = (await pubTabsStore().open(PUB, accountId, label, randomUUID()))!;
  for (const [revision, change] of changes.entries()) {
    expect((await pubTabsStore().change(PUB, accountId, opened.id, revision, randomUUID(), (held) => changeTab(held, change))).outcome).toBe("saved");
  }
  return opened.id;
}
const request = async (date: string, time: string, partySize: number, outcome: "accepted" | null) => {
  const store = tableRequestsStore();
  const { id } = await store.create({ venueId: PUB, requesterUserId: "guest", name: "Sam Drinker", partySize, date, time, note: null, contactKind: "email", contactValue: "sam@example.com" });
  await store.markEmailed(id);
  if (outcome) expect(await store.answer(id, PUB, "alice", null, outcome)).not.toBeNull();
};
const night = async (title: string, onDate: string, answer: "accepted" | "declined") => {
  const sent = await operatorProposalsStore().create({ venueId: PUB, accountId: "alice", type: "event", payload: { title, startsAt: "8pm", onDate } });
  expect((await operatorProposalsStore().decide(sent.id, answer)).outcome).toBe(answer);
};
/** Monday's trading: one tab left open from Sunday, then a day of tabs, stock, a table and a quiz. */
async function monday() {
  vi.setSystemTime(new Date("2026-12-27T22:00:00Z"));
  const left = await tab("alice", "Mr Drinker", { type: "add", lines: [RED] });
  await tab("alice", "Sunday", { type: "add", lines: [STOUT] }, { type: "close" });
  await request("2026-12-27", "23:00", 4, "accepted");
  await night("Sunday roast", "2026-12-27", "accepted");
  vi.setSystemTime(new Date("2026-12-28T20:00:00Z"));
  await tab("alice", "Table 4", { type: "add", lines: [STOUT, RED] }, { type: "close" });
  await tab("staff", "Bar", { type: "add", lines: [STOUT] }, { type: "close" });
  await tab("alice", "Garden", { type: "add", lines: [STOUT] });
  await tab("alice", "Snug", { type: "add", lines: [RED] }, { type: "void" });
  expect(await pubStockStore().add(PUB, "alice", [{ name: "Stout", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false }])).toBe(1);
  const [keg] = await pubStockStore().read(PUB);
  await pubStockStore().count(PUB, "alice", keg!.id, "stout|11 gal keg", 12);
  expect(await pubStockStore().move(PUB, "staff", [
    { lineKey: "stout|11 gal keg", kind: "sale", tenths: -1.363632, key: "tab:t:l:round-0001" },
    { lineKey: "stout|11 gal keg", kind: "sale", tenths: 0.454544, key: "tab:t:l:round-0002" },
    { lineKey: "stout|11 gal keg", kind: "waste", tenths: -2, key: "waste-0001" },
  ])).toBe(3);
  await request("2026-12-28", "21:30", 6, null);
  await request("2026-12-28", "21:00", 8, "accepted");
  await night("Quiz night", "2026-12-28", "accepted");
  return { left, keg: keg!.id };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.caller = null;
  __resetPintDrops();
  __resetVenueOperators();
  __resetPubTabs();
  __resetPubStock();
  __resetTableRequests();
  __resetOperatorProposals();
  for (const [account, venue] of [["alice", PUB], ["staff", PUB], ["bob", RIVAL]] as const) await verify(account, venue);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a pub's day book", () => {
  it("answers only the pub's operator, and only for today or an earlier day", async () => {
    await monday();
    expect((await read(PUB)).status).toBe(401);
    state.caller = "bob";
    for (const venueId of [PUB, "venue-nowhere"]) {
      const response = await read(venueId);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toMatch(/Stout|Quiz|takings/);
    }
    // Bob's own pub has had no day.
    expect(await (await read(RIVAL)).json()).toMatchObject({ book: { tabs: { ready: true, takingsPence: 0, closed: 0, open: { count: 0 } }, stock: { ready: true, lines: [] }, needs: [] } });
    state.caller = "alice";
    for (const day of ["2026-12-29", "2026-02-30", "yesterday"]) expect((await read(PUB, day)).status).toBe(400);
  });

  it("adds up the day in totals, names no person, and lists what needs the pub with where to act", async () => {
    const { left, keg } = await monday();
    state.caller = "staff";
    const response = await read(PUB);
    const text = await response.text();
    expect(JSON.parse(text).book).toEqual({
      day: "2026-12-28", from: "2026-12-28T05:00:00.000Z", to: "2026-12-29T05:00:00.000Z", today: true, currency: "GBP",
      tabs: {
        ready: true, takingsPence: 8 * 620 + 750, closed: 2, voided: 1,
        open: { count: 2, pence: 4 * 620 + 750, earlier: 1, earliestId: left },
        drinks: { total: 9, top: [{ ...STOUT, quantity: 8, pence: 4960 }, { ...RED, pence: 750 }].map(({ field, name, quantity, pence }) => ({ field, name, quantity, pence })) },
      },
      stock: {
        ready: true, soldTenths: 0.91, deliveredTenths: 0, wasteTenths: 2, arrivals: { orders: 0, tenths: 0 }, counted: 1,
        lines: [{ name: "Stout", pack: "11 gal keg", soldTenths: 0.91, inTenths: 0, wasteTenths: 2 }], belowPar: { count: 1, id: keg },
      },
      tables: { ready: true, waiting: 1, expected: { groups: 1, people: 8, held: 0 } },
      nights: { ready: true, nights: [{ kind: "event", title: "Quiz night", detail: "8pm" }] },
      needs: [
        { kind: "table-requests", count: 1, section: "tonight", id: null },
        { kind: "tabs-left-open", count: 1, section: "tonight", id: left },
        { kind: "stock-below-par", count: 1, section: "stock", id: keg },
      ],
    });
    // No tab label, no guest, no contact and no account, in any part.
    expect(text).not.toMatch(/Drinker|Table 4|Garden|Snug|sam@|guest|alice|staff/);

    // Sunday, read on Monday: its own money, and none of the facts that are only true now.
    expect(await book("2026-12-27")).toMatchObject({
      day: "2026-12-27", today: false, tabs: { takingsPence: 4 * 620, closed: 1, voided: 0, open: null }, stock: { soldTenths: 0, counted: 0, belowPar: null },
      tables: { waiting: null, expected: { groups: 1, people: 4 } }, nights: { nights: [{ title: "Sunday roast" }] }, needs: [],
    });

    // A busy pub since: 60 newer requests for a later day and four newer nights we said no to. No day loses a row to them.
    vi.setSystemTime(new Date("2026-12-28T20:05:00Z"));
    for (let sent = 0; sent < 60; sent += 1) await request("2027-01-05", "19:00", 2, "accepted");
    for (let sent = 0; sent < 4; sent += 1) await night("Darts", "2027-01-05", "declined");
    // A table after midnight is still Monday's trade, and a request for next week with no answer waits today.
    await request("2026-12-29", "00:30", 7, "accepted");
    await request("2027-01-06", "19:00", 6, null);
    expect(await book("2026-12-27")).toMatchObject({ tables: { expected: { groups: 1, people: 4 } }, nights: { nights: [{ title: "Sunday roast" }] } });
    expect(await book()).toMatchObject({ tables: { waiting: 2, expected: { groups: 2, people: 15 } }, nights: { nights: [{ title: "Quiz night" }] } });
  });

  it("answers the other parts when one cannot be read, and says which is not there yet and which failed", async () => {
    await monday();
    state.caller = "alice";
    vi.spyOn(pubTabsStore(), "between").mockRejectedValue(new Error("Could not find the table 'public.pub_tabs' in the schema cache"));
    expect(await book()).toMatchObject({
      tabs: { ready: false, failed: false }, stock: { ready: true, wasteTenths: 2 }, tables: { ready: true, waiting: 1 }, nights: { ready: true },
      needs: [{ kind: "table-requests" }, { kind: "stock-below-par" }],
    });
    vi.restoreAllMocks();
    // The stock list is there and the record of its moves is not (0333 without 0344), or the read fails.
    for (const [error, failed] of [[new Error("Could not find the table 'public.pub_stock_moves' in the schema cache"), false], [new Error("connection reset"), true]] as const) {
      vi.spyOn(pubStockStore(), "movedBetween").mockRejectedValue(error);
      expect(await book()).toMatchObject({ tabs: { ready: true, closed: 2 }, stock: { ready: false, failed }, needs: [{ kind: "table-requests" }, { kind: "tabs-left-open" }] });
      vi.restoreAllMocks();
    }
    // A pub that has sent more nights than one read holds is not told that nothing is on.
    for (let sent = 0; sent < 500; sent += 1) await operatorProposalsStore().create({ venueId: PUB, accountId: "alice", type: "event", payload: { title: "Darts", onDate: "2027-01-05" } });
    expect(await book()).toMatchObject({ tabs: { ready: true }, tables: { ready: true }, nights: { ready: false, failed: true } });
    vi.spyOn(tableRequestsStore(), "listEmailedForDay").mockRejectedValue(new Error("connection reset"));
    vi.spyOn(operatorProposalsStore(), "listNightsForVenue").mockRejectedValue(new Error("connection reset"));
    vi.spyOn(venueOperatorsStore(), "verifiedOperatorAccountIds").mockRejectedValue(new Error("connection reset"));
    // Every part is down, and the answer is still 200 with no figure in it.
    const down = await book();
    expect(down).toMatchObject({ day: "2026-12-28", needs: [] });
    for (const part of [down.tabs, down.stock, down.tables, down.nights]) expect(part).toEqual({ ready: false, failed: true });
  });

  it("shows a later operator none of an earlier operator's tabs or stock", async () => {
    await monday();
    await revoke("alice", PUB);
    await revoke("staff", PUB);
    await verify("carol", PUB);
    state.caller = "carol";
    const later = await book();
    expect(later).toMatchObject({
      tabs: { ready: true, takingsPence: 0, closed: 0, voided: 0, open: { count: 0, pence: 0, earlier: 0, earliestId: null }, drinks: { total: 0, top: [] } },
      stock: { ready: true, soldTenths: 0, wasteTenths: 0, counted: 0, lines: [], belowPar: { count: 0, id: null } },
    });
    expect(later.needs.map((need) => need.kind)).toEqual(["table-requests"]);
    expect(JSON.stringify([later.tabs, later.stock])).not.toMatch(/Stout|House red/);
    // The earlier operator comes back and reads their day again: a revoke hid it and removed nothing.
    await verify("alice", PUB);
    state.caller = "alice";
    expect((await book()).tabs).toMatchObject({ closed: 1, takingsPence: 4 * 620 + 750 });
  });
});

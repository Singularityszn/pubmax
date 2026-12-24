// PubMaxx for Business reads: an account sees its own pubs, and only a verified operator reads a pub's figures.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
}));
const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
}));
vi.mock("@/lib/venueIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueIndex")>();
  return {
    ...actual,
    lookupCanonicalVenue: async (id: string) => ["venue-crown", "venue-lamb"].includes(id)
      ? { status: "found", canonicalId: id, venue: { id, name: id === "venue-crown" ? "The Crown" : "The Lamb", borough: "Camden", lat: 51.5, lng: -0.1, kind: "pub" } }
      : actual.lookupCanonicalVenue(id),
  };
});

import { GET as readPrices } from "@/app/api/business/prices/route";
import { GET as readPubs } from "@/app/api/business/pubs/route";
import { GET as readSummary } from "@/app/api/business/summary/route";
import { PATCH as answerRequest } from "@/app/api/table-requests/route";
import { POST as propose } from "@/app/api/operator-proposals/route";
import { priceCorrection } from "@/lib/businessPrices";
import { summariseBusiness, type VenueCountRow } from "@/lib/businessSummary";
import { londonDayKey } from "@/lib/londonHour";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetOperatorProposals, operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { __resetTableRequests, tableRequestsStore } from "@/lib/tableRequestsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

async function claim(accountId: string, venueId: string, decision?: "verified" | "revoked") {
  const store = venueOperatorsStore();
  const filed = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  if (decision) await store.setState(filed.id, "verified", filed.createdAt);
  if (decision === "revoked") await store.setState(filed.id, "revoked", filed.createdAt);
}
const pubs = () => readPubs(new Request("https://pubmaxxing.com/api/business/pubs"));
const summary = (venueId: string) => readSummary(new Request(`https://pubmaxxing.com/api/business/summary?venueId=${venueId}`));

beforeEach(() => {
  state.caller = null;
  __resetPintDrops();
  __resetVenueOperators();
  __resetTableRequests();
  __resetOperatorProposals();
});

describe("PubMaxx for Business reads", () => {
  it("refuses a caller with no account", async () => {
    expect((await pubs()).status).toBe(401);
    expect((await summary("venue-crown")).status).toBe(401);
  });

  it("lists only the caller's own pubs with the state of each claim", async () => {
    await claim("alice", "venue-crown", "verified");
    await claim("alice", "venue-lamb");
    await claim("bob", "venue-lamb", "verified");
    state.caller = "alice";
    const body = await (await pubs()).json();
    expect(body.pubs).toHaveLength(2);
    expect(body.pubs).toEqual(expect.arrayContaining([
      { venueId: "venue-crown", name: "The Crown", area: "Camden", state: "verified" },
      { venueId: "venue-lamb", name: "The Lamb", area: "Camden", state: "pending" },
    ]));
  });

  it("gives figures to a verified operator and answers everyone else alike", async () => {
    await claim("alice", "venue-crown", "verified");
    await claim("bob", "venue-crown");
    await claim("carol", "venue-crown", "revoked");
    state.caller = "alice";
    expect((await summary("venue-crown")).status).toBe(200);
    const refusals: [number, string][] = [];
    for (const [caller, venueId] of [["alice", "venue-lamb"], ["alice", "venue-nowhere"], ["bob", "venue-crown"], ["carol", "venue-crown"]] as const) {
      state.caller = caller;
      const response = await summary(venueId);
      refusals.push([response.status, await response.text()]);
    }
    expect(refusals.every(([status, text]) => status === 403 && text === refusals[0]![1])).toBe(true);
  });
});

it("takes an answer from the pub's operator alone, once, and never a visit before the day", async () => {
  await claim("alice", "venue-crown", "verified");
  await claim("bob", "venue-lamb", "verified");
  const store = tableRequestsStore();
  const { id } = await store.create({
    venueId: "venue-crown", requesterUserId: "guest", name: "Sam", partySize: 8, date: londonDayKey(Date.now() + 2 * 86_400_000),
    time: "19:30", note: null, contactKind: "email", contactValue: "sam@example.com",
  });
  await store.markEmailed(id);
  const answer = async (caller: string | null, body: Record<string, unknown>) => {
    state.caller = caller;
    return answerRequest(new Request("https://pubmaxxing.com/api/table-requests", {
      method: "PATCH", body: JSON.stringify({ venueId: "venue-crown", id, from: null, ...body }),
    }));
  };
  expect((await answer(null, { to: "accepted" })).status).toBe(401);
  expect((await answer("bob", { to: "accepted" })).status).toBe(403);
  expect((await answer("bob", { venueId: "venue-lamb", to: "accepted" })).status).toBe(409);
  expect((await answer("alice", { to: "paid" })).status).toBe(400);
  expect((await answer("alice", { to: "came" })).status).toBe(409);
  const accepted = await answer("alice", { to: "accepted" });
  expect(accepted.status).toBe(200);
  expect(await accepted.text()).not.toContain("guest");
  expect((await answer("alice", { to: "declined" })).status).toBe(409);
});

describe("a pub's two weeks", () => {
  // Noon on the day after the clocks go back, so the window crosses the change.
  const now = Date.parse("2026-10-26T12:00:00Z");
  const rows: VenueCountRow[] = [
    { day: "2026-10-26", signal: "opened", total: 4 },
    { day: "2026-10-20", signal: "opened", total: 3 },
    { day: "2026-10-19", signal: "opened", total: 5 },
    { day: "2026-10-13", signal: "opened", total: 1 },
  ];
  const wanted = { current: 2, previous: 1 };
  const planned = { current: 0, previous: 0 };
  const came = { current: 0, previous: 0 };

  it("compares seven London days with the seven before them", () => {
    const { figures, opens } = summariseBusiness({ rows, since: "2026-10-01", wanted, planned, came, visits: came, now });
    expect(figures.find(({ key }) => key === "opened")).toEqual({ key: "opened", total: 7, previous: 6 });
    expect(opens.map(({ day }) => day)).toHaveLength(new Set(opens.map(({ day }) => day)).size);
    expect(opens[0]).toEqual({ day: "2026-10-13", total: 1 });
    expect(opens[13]).toEqual({ day: "2026-10-26", total: 4 });
  });

  it("never shows a day before counting began as a quiet day", () => {
    const { figures, opens } = summariseBusiness({ rows: rows.slice(0, 2), since: "2026-10-20", wanted, planned, came, visits: came, now });
    expect(figures.find(({ key }) => key === "opened")?.previous).toBeNull();
    expect(opens.slice(0, 7).every(({ total }) => total === null)).toBe(true);
    expect(opens[8]?.total).toBe(0);
  });
});

describe("Prices a pub sends", () => {
  it("shows its operator our list and what became of each new price, and shows a rival neither", async () => {
    const pub = "venue-1yd70c7";
    const prices = async () => {
      const response = await readPrices(new Request(`https://pubmaxxing.com/api/business/prices?venueId=${pub}`));
      return { status: response.status, body: await response.json() };
    };
    const send = (field: string, price: number) => propose(new Request("https://pubmaxxing.com/api/operator-proposals", {
      method: "POST", body: JSON.stringify({ venueId: pub, ...priceCorrection(field, price) }),
    }));
    await claim("alice", pub, "verified");
    await claim("bob", "venue-lamb", "verified");
    state.caller = "bob";
    expect((await prices()).status).toBe(403);
    expect((await send("Guinness, pint", 6.2)).status).toBe(403);

    state.caller = "alice";
    const { field } = (await prices()).body.drinks[0];
    expect(field).toBe("Estrella, pint");
    expect((await send(field, 6.2)).status).toBe(201);
    expect((await prices()).body.sent).toEqual([{ field, price: 6.2, status: "pending" }]);
    const [filed] = await operatorProposalsStore().listCorrectionsForVenue(pub);
    await operatorProposalsStore().decide(filed!.id, "accepted");
    expect((await prices()).body.sent).toEqual([{ field, price: 6.2, status: "accepted" }]);
  });
});

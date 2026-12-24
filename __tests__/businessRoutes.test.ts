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
vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async (id: string) => ["venue-crown", "venue-lamb"].includes(id)
    ? { status: "found", canonicalId: id, venue: { id, name: id === "venue-crown" ? "The Crown" : "The Lamb", borough: "Camden", lat: 51.5, lng: -0.1, kind: "pub" } }
    : { status: "unknown", canonicalId: id },
}));

import { GET as readPubs } from "@/app/api/business/pubs/route";
import { GET as readSummary } from "@/app/api/business/summary/route";
import { summariseBusiness, type VenueCountRow } from "@/lib/businessSummary";
import { __resetPintDrops } from "@/lib/pintDrops";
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

  it("compares seven London days with the seven before them", () => {
    const { figures, opens } = summariseBusiness({ rows, since: "2026-10-01", wanted, planned, now });
    expect(figures.find(({ key }) => key === "opened")).toEqual({ key: "opened", total: 7, previous: 6 });
    expect(opens.map(({ day }) => day)).toHaveLength(new Set(opens.map(({ day }) => day)).size);
    expect(opens[0]).toEqual({ day: "2026-10-13", total: 1 });
    expect(opens[13]).toEqual({ day: "2026-10-26", total: 4 });
  });

  it("never shows a day before counting began as a quiet day", () => {
    const { figures, opens } = summariseBusiness({ rows: rows.slice(0, 2), since: "2026-10-20", wanted, planned, now });
    expect(figures.find(({ key }) => key === "opened")?.previous).toBeNull();
    expect(opens.slice(0, 7).every(({ total }) => total === null)).toBe(true);
    expect(opens[8]?.total).toBe(0);
  });
});

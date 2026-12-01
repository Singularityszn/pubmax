import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/authServer", async (original) => ({
  ...await original<typeof import("@/lib/authServer")>(),
  callerAuthIdentity: async () => ({ id: "fake-match-operator" }),
}));

const source = vi.hoisted(() => ({ available: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/pintDrops", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/pintDrops")>(),
  isLimited: async () => false,
}));
vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: async () => source.available ? [{
    id: "venue-a", name: "Pub A", area: "Soho", lat: 51.511, lng: -0.134,
    cheapestPrice: 5, cheapestPint: "Lager", priceSource: "Pub menu", priceObservedAt: "2026-01-01",
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false, hasStory: false, canonical: true,
  }] : [],
}));
vi.mock("@/lib/venueDetailIndex", () => ({
  lookupVenueDetail: async () => ({ status: "found", venue: {
    cheapestPrice: 5, cheapestPint: "Lager", prices: [{
      price_gbp: 5, pint_name: "Lager", pub_url: "https://example.com/menu", scraped_at_values: "2026-01-01",
    }],
  } }),
}));

import { GET as findShortlist } from "@/app/api/plans/shortlist/route";
import { GET as guestShortlist } from "@/app/api/invite/[token]/vote/route";
import { POST as propose } from "@/app/api/operator-proposals/route";
import { memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";
import { memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { memoryWhatsOnListingStore } from "@/lib/whatsOnListingStore";
import { mutatePlanShortlist } from "@/lib/planShortlistStore";
import { planStateResult } from "@/lib/planStore";
import { POST } from "@/app/api/plans/route";
import { GET as readHostShortlist } from "@/app/api/plans/[id]/shortlist/route";
import { planMemberCookieCapability } from "@/lib/planMemberCapability";
import { shortlistCandidates, shortlistFilters } from "@/lib/planShortlistCandidates.server";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { __resetMemoryPlans, planMemberIdentity } from "@/lib/planStore";

const input = {
  startTime: "2026-06-29T12:00:00.000Z",
  shortlist: { filters: "area=piccadilly-soho&anchor=venue-a&pintLimit=6", venueIds: ["venue-a"], budgetLimitPence: 3000 },
};

function create(key: string, body: typeof input & { title?: unknown } = input) {
  return POST(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  __resetMemoryPlans();
  source.available = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-29T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  __resetMemoryPlans();
});

describe("shortlist creation recovers a lost response from submitted intent", () => {
  it.each(["expired price", "unavailable pub"])("returns the saved Plan and organiser capability after an %s", async (change) => {
    const first = await create("shortlist-lost-response");
    expect(first.status).toBe(201);
    const saved = await first.json() as { planId: string };
    const initial = await readPlanShortlist(saved.planId);
    expect(initial.status === "found" && initial.view.options[0]?.listedPint?.priceGbp).toBe(5);

    vi.setSystemTime(new Date("2026-07-01T12:00:00Z"));
    source.available = change !== "unavailable pub";
    const filters = shortlistFilters(new URLSearchParams(input.shortlist.filters));
    if (!filters) throw new Error("Invalid fixture filters");
    const current = await shortlistCandidates(filters);
    expect(current[0]?.listedPint ?? null).toBeNull();
    if (!source.available) expect(current).toEqual([]);

    const replay = await create("shortlist-lost-response");
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual({ planId: saved.planId, created: false });
    const memberToken = (response: Response) => planMemberCookieCapability(new Request("http://localhost", {
      headers: { cookie: response.headers.get("set-cookie")!.split(";")[0]! },
    }), saved.planId);
    expect(memberToken(replay)).toBe(memberToken(first));
    const identity = await planMemberIdentity(saved.planId, memberToken(replay));
    expect(identity?.role).toBe("host");

    const visible = await readPlanShortlist(saved.planId);
    expect(visible.status === "found" && visible.view.options[0]?.listedPint).toBeNull();
    const fresh = await create("new-shortlist-request");
    expect(fresh.status).toBe(source.available ? 201 : 409);
    if (source.available) {
      const freshBody = await fresh.json() as { planId: string };
      const freshView = await readPlanShortlist(freshBody.planId);
      expect(freshView.status === "found" && freshView.view.options[0]?.listedPint).toBeNull();
    }
  });

  it("saves the host's title and protects it behind organiser access", async () => {
    const response = await create("named-shortlist", { ...input, title: "  Example birthday at the pub  " });
    expect(response.status).toBe(201);
    const { planId } = await response.json() as { planId: string };
    const params = Promise.resolve({ id: planId });
    const url = `http://localhost/api/plans/${planId}/shortlist`;
    const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
    const host = await readHostShortlist(new Request(url, { headers: { cookie } }), { params });
    expect(await host.json()).toMatchObject({ title: "Example birthday at the pub" });

    const stranger = await readHostShortlist(new Request(url), { params });
    expect(stranger.status).toBe(403);
    expect(await stranger.text()).not.toContain("Example birthday at the pub");

    const replay = await create("named-shortlist", { ...input, title: "Example birthday at the pub" });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual({ planId, created: false });
    const changed = await create("named-shortlist", { ...input, title: "A different night" });
    expect(changed.status).toBe(409);
  });

  it("keeps the old request key valid when the default title is submitted explicitly", async () => {
    const response = await create("default-shortlist-title");
    expect(response.status).toBe(201);
    const { planId } = await response.json() as { planId: string };
    const replay = await create("default-shortlist-title", { ...input, title: "Group night" });
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual({ planId, created: false });
  });

  it("rejects a non-text title", async () => {
    expect((await create("bad-shortlist-title", { ...input, title: 7 })).status).toBe(400);
  });

  it.each([
    { ...input, startTime: "2026-06-29T13:00:00.000Z" },
    { ...input, shortlist: { ...input.shortlist, budgetLimitPence: 4000 } },
    { ...input, shortlist: { ...input.shortlist, venueIds: ["venue-b"] } },
    { ...input, shortlist: { ...input.shortlist, filters: "area=piccadilly-soho&anchor=venue-a&pintLimit=7" } },
  ])("refuses a changed submission with the original key: %j", async (changed) => {
    expect((await create("shortlist-changed-submission")).status).toBe(201);
    source.available = false;
    const response = await create("shortlist-changed-submission", changed);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "This request key was used for a different shortlist." });
  });
});

it("only plans the exact fixture confirmed by the verified pub", async () => {
  const kickoff = "2026-06-30T18:00:00.000Z";
  const title = "Example Athletic v Sample United";
  await memoryWhatsOnListingStore.replaceKind("sport", [{
    kind: "sport", id: "sport-fixture-fd-000000-test-pub", title, startsAt: kickoff,
    venueId: "venue-a", placeName: "Example Sports Pub", confidence: "derived",
    source: { label: "Example sport listing", url: "https://example.invalid/sport" },
    observedAt: new Date().toISOString(),
  }], new Date().toISOString());
  const response = await findShortlist(new Request("http://localhost/api/plans/shortlist?fixtures"));
  expect(response.status).toBe(200);
  const { fixtures } = await response.json();
  const fixture = fixtures.find((item: { title: string }) => item.title === title);
  expect(fixture).toBeDefined();
  const filters = new URLSearchParams({ area: "piccadilly-soho", fixture: fixture.key, anchor: "venue-a" });
  const body = { ...input, shortlist: { ...input.shortlist, filters: String(filters) } };
  const find = async () => (await findShortlist(new Request(`http://localhost/api/plans/shortlist?${filters}`))).json();
  expect((await find()).options).toEqual([]);
  expect((await create("fake-unconfirmed", body)).status).toBe(409);

  const request = () => new Request("http://localhost/api/operator-proposals", {
    method: "POST", body: JSON.stringify({ venueId: "venue-a", screening: fixture.key }),
  });
  expect((await propose(request())).status).toBe(403);
  const claim = await memoryVenueOperatorStore.claim({
    accountId: "fake-match-operator", venueId: "venue-a", evidenceKind: "phone", evidenceNote: "Test only",
  });
  await memoryVenueOperatorStore.setState(claim.id, "verified");
  const submitted = await propose(request());
  expect(submitted.status).toBe(201);
  const { proposal } = await submitted.json();
  expect((await find()).options).toEqual([]);
  await memoryOperatorProposalStore.decide(proposal.id, "accepted");
  expect((await find()).options).toMatchObject([{ venueId: "venue-a", screening: { confirmedAt: proposal.createdAt } }]);
  const elsewhere = new URLSearchParams(filters);
  elsewhere.set("area", "clapham");
  expect((await (await findShortlist(new Request(`http://localhost/api/plans/shortlist?${elsewhere}`))).json()).options).toEqual([]);
  const saved = await create("fake-match-plan", body);
  expect(saved.status).toBe(201);
  const { planId } = await saved.json();
  const result = await readPlanShortlist(planId);
  if (result.status !== "found") throw new Error("Missing test shortlist");
  const confirm = (startTime: string) => mutatePlanShortlist(planId, {
    kind: "confirm", hostId: result.organiserId, startTime, venueId: "venue-a",
  });
  expect((await confirm("2026-06-30T17:00:00.000Z")).status).toBe("invalid");
  expect((await confirm(kickoff)).status).toBe("saved");
  expect(await planStateResult(planId)).toMatchObject({ plan: { plan: { startTime: kickoff }, stops: [{ venueId: "venue-a" }] } });
  await memoryOperatorProposalStore.decide(proposal.id, "declined");
  expect((await find()).options).toEqual([]);
  expect((await create("fake-withdrawn", body)).status).toBe(409);
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
  vi.setSystemTime(new Date("2026-06-30T18:15:00Z"));
  const token = result.inviteToken;
  const guest = await guestShortlist(new Request(`http://localhost/api/invite/${token}/vote`), {
    params: Promise.resolve({ token }),
  });
  expect(guest.status).toBe(200);
  expect(await guest.json()).toMatchObject({ shortlist: { screeningChanged: true } });
});

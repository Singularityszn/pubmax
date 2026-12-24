import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("@/lib/authServer", async (original) => ({
  ...await original<typeof import("@/lib/authServer")>(),
  callerAuthIdentity: async () => ({ id: "fake-match-operator" }),
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
}));

const source = vi.hoisted(() => ({ available: true, undated: false, second: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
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
  loadConciergeVenues: async (city: string) => city === "leeds" ? ["venue-lds-abc", "venue-lds-def"].map((id) => ({
    id, name: id, area: "Leeds", lat: 53.798, lng: -1.544, cheapestPrice: null,
    amenities: {}, nearWater: false, hasStory: false, canonical: true,
  })) : source.available ? [{
    id: "venue-a", name: "Pub A", area: "Soho", lat: 51.511, lng: -0.134,
    cheapestPrice: 5, cheapestPint: "Lager", priceSource: "Pub menu", ...(source.undated ? {} : { priceObservedAt: "2026-01-01" }),
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false, hasStory: false, canonical: true,
  }, ...(source.second ? [{
    id: "venue-b", name: "Pub B", area: "Soho", lat: 51.512, lng: -0.135,
    cheapestPrice: 5, cheapestPint: "Lager", priceSource: "Pub menu", priceObservedAt: "2026-01-01",
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false, hasStory: false, canonical: true,
  }] : [])] : [],
}));
vi.mock("@/lib/venueDetailIndex", () => ({
  lookupVenueDetail: async () => ({ status: "found", venue: {
    cheapestPrice: 5, cheapestPint: "Lager", prices: [{
      price_gbp: 5, pint_name: "Lager", pub_url: "https://example.com/menu", ...(source.undated ? {} : { scraped_at_values: "2026-01-01" }),
    }],
  } }),
}));

import { GET as findShortlist } from "@/app/api/plans/shortlist/route";
import { accountWithHandle, signedInAs } from "./helpers/inviteRsvpAccount";
import { POST as voteShortlist } from "@/app/api/invite/[token]/vote/route";
import { GET as guestShortlist } from "@/app/api/invite/[token]/vote/route";
import { POST as propose } from "@/app/api/operator-proposals/route";
import { __resetVenueOperators, memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";
import { __resetOperatorProposals, memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { __resetWhatsOnListingStore, memoryWhatsOnListingStore } from "@/lib/whatsOnListingStore";
import { mutatePlanShortlist } from "@/lib/planShortlistStore";
import { planStateResult } from "@/lib/planStore";
import { POST } from "@/app/api/plans/route";
import { GET as readHostShortlist } from "@/app/api/plans/[id]/shortlist/route";
import { planMemberCookieCapability } from "@/lib/planMemberCapability";
import { shortlistCandidates, shortlistFilters } from "@/lib/planShortlistCandidates.server";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { __resetMemoryPlans, memoryPlanHostUserId, planMemberIdentity, readMemoryPlanShortlist } from "@/lib/planStore";

const input = {
  startTime: "2026-06-29T12:00:00.000Z",
  shortlist: { filters: "area=piccadilly-soho&anchor=venue-a&pintLimit=6", venueIds: ["venue-a"], budgetLimitPence: 3000 },
};

function create(key: string, body: typeof input & { title?: unknown } = input) {
  return POST(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify(body),
  }));
}

beforeEach(async () => {
  await accountWithHandle("shortlistguest");
  __resetMemoryPlans();
  __resetOperatorProposals();
  __resetVenueOperators();
  __resetWhatsOnListingStore();
  source.available = true;
  source.undated = false;
  source.second = false;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-29T12:00:00Z"));
});

it("previews and creates the requested regional pair without replacing missing records", async () => {
  const ids = ["venue-lds-def", "venue-lds-abc"];
  const area = await findShortlist(new Request("http://localhost/api/plans/shortlist?area=leeds-city-centre"));
  expect(area.status).toBe(200);
  expect((await area.json()).options.map((o: { venueId: string }) => o.venueId).sort()).toEqual([...ids].sort());
  const preview = await findShortlist(new Request(`http://localhost/api/plans/shortlist?comparison=${ids.join(",")}`));
  expect((await preview.json()).options).toMatchObject(ids.map((venueId) => ({ venueId, listedPint: null })));
  const response = await POST(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": "regional-pair", ...signedInAs("user-shortlistguest") },
    body: JSON.stringify({ startTime: input.startTime, shortlist: { comparisonVenueIds: ids } }),
  }));
  expect(response.status).toBe(201);
  const { planId } = await response.json();
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { options: ids.map((venueId) => ({ venueId })) } });
});

it("creates the selected comparison pubs in order for the authenticated host", async () => {
  source.second = true;
  const ids = ["venue-b", "venue-a"];
  const response = await POST(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": "comparison-exact", ...signedInAs("user-shortlistguest") },
    body: JSON.stringify({ startTime: input.startTime, shortlist: { comparisonVenueIds: ids } }),
  }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  const { planId } = await response.json();
  expect((await readPlanShortlist(planId))).toMatchObject({ status: "found", view: { options: [
    { venueId: "venue-b" }, { venueId: "venue-a" },
  ] } });
  expect(memoryPlanHostUserId(planId)).toBe("user-shortlistguest");
});

it("does not publish a comparison when one selected pub is unavailable", async () => {
  const comparison = ["venue-a", "venue-missing"];
  const preview = await findShortlist(new Request(`http://localhost/api/plans/shortlist?comparison=${comparison.join(",")}`));
  expect(preview.status).toBe(200);
  expect((await preview.json()).options.map((option: { venueId: string }) => option.venueId)).toEqual(["venue-a"]);
  const response = await POST(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": "comparison-missing" },
    body: JSON.stringify({ startTime: input.startTime, shortlist: { comparisonVenueIds: comparison } }),
  }));
  expect(response.status).toBe(409);
});

async function publishFixture(title: string, kickoff: string, id = "sport-fixture-fd-regression-pub") {
  await memoryWhatsOnListingStore.replaceKind("sport", [{
    kind: "sport", id, title, startsAt: kickoff,
    venueId: "venue-a", placeName: "Test sports pub", confidence: "derived",
    source: { label: "Test fixture", url: "https://example.invalid/fixture" },
    observedAt: new Date().toISOString(),
  }], new Date().toISOString());
  const response = await findShortlist(new Request("http://localhost/api/plans/shortlist?fixtures"));
  const { fixtures } = await response.json();
  return fixtures.find((item: { title: string }) => item.title === title);
}

async function confirmFixturePlan(title: string, kickoff: string) {
  const fixture = await publishFixture(title, kickoff);
  const proposal = await memoryOperatorProposalStore.create({
    venueId: "venue-a", accountId: "fake-match-operator", type: "event",
    payload: { screening: fixture.key, title: `Showing ${title}`, startsAt: kickoff },
  });
  await memoryOperatorProposalStore.decide(proposal.id, "accepted");
  const filters = new URLSearchParams({ area: "piccadilly-soho", fixture: fixture.key });
  const saved = await create("fixture-regression", { ...input, shortlist: { ...input.shortlist, filters: String(filters) } });
  expect(saved.status).toBe(201);
  const { planId } = await saved.json();
  const result = await readPlanShortlist(planId);
  if (result.status !== "found") throw new Error("Missing test Plan");
  expect((await mutatePlanShortlist(planId, {
    kind: "confirm", hostId: result.organiserId, venueId: "venue-a", startTime: kickoff,
  })).status).toBe("saved");
  return { planId, fixture, token: result.inviteToken, filters };
}

it.each([
  ["Arsenal FC v Chelsea FC", "Arsenal v Chelsea"],
  ["Arsenal v Chelsea", "Arsenal FC v Chelsea FC"],
])("keeps a confirmed pub and Plan when a provider renames %s to %s", async (original, fallback) => {
  const kickoff = "2026-06-30T18:00:00.000Z";
  const { planId, fixture } = await confirmFixturePlan(original, kickoff);
  const renamed = await publishFixture(fallback, kickoff, "sport-fixture-of-regression-pub");
  expect(renamed.key).toBe(fixture.key);
  const response = await findShortlist(new Request(`http://localhost/api/plans/shortlist?area=piccadilly-soho&fixture=${renamed.key}`));
  expect(await response.json()).toMatchObject({ options: [{ venueId: "venue-a" }] });
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: false } });
  const rescheduled = await publishFixture("Arsenal v Chelsea", "2026-06-30T20:00:00.000Z");
  expect(rescheduled.key).not.toBe(fixture.key);
  const reversed = await publishFixture("Chelsea v Arsenal", kickoff);
  expect(reversed.key).not.toBe(fixture.key);
});

it.each(["2026-06-30T16:00:00.000Z", "2026-06-30T20:00:00.000Z"])(
  "retains a changed kick-off of %s after the original time and catalogue removal", async (newKickoff) => {
    const kickoff = "2026-06-30T18:00:00.000Z";
    const title = "Example Athletic v Sample United";
    const { planId, token } = await confirmFixturePlan(title, kickoff);
    await publishFixture(title, newKickoff);
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
      screeningChanged: true, screeningScheduleChange: { kickoff: newKickoff },
      confirmed: { startTime: kickoff },
    } });
    expect(readMemoryPlanShortlist(planId)?.shortlist.options[0]?.screening?.scheduleChange).toMatchObject({ kickoff: newKickoff });
    vi.setSystemTime(new Date("2026-06-30T18:15:00Z"));
    await memoryWhatsOnListingStore.replaceKind("sport", [], new Date().toISOString());
    const guest = await guestShortlist(new Request(`http://localhost/api/invite/${token}/vote`, { headers: signedInAs("user-shortlistguest") }), { params: Promise.resolve({ token }) });
    expect(await guest.json()).toMatchObject({ shortlist: {
      screeningChanged: true, screeningScheduleChange: { kickoff: newKickoff },
    } });
    await publishFixture(title, kickoff);
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
      screeningChanged: true, screeningScheduleChange: { kickoff },
    } });
    const restoredGuest = await guestShortlist(new Request(`http://localhost/api/invite/${token}/vote`, { headers: signedInAs("user-shortlistguest") }), { params: Promise.resolve({ token }) });
    expect(await restoredGuest.json()).toMatchObject({ shortlist: {
      screeningChanged: true, screeningScheduleChange: { kickoff },
    } });
    await memoryWhatsOnListingStore.replaceKind("sport", [], new Date().toISOString());
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
      screeningChanged: true, screeningScheduleChange: { kickoff },
    } });
  },
);

it("requires a fresh accepted proposal before clearing a restored schedule", async () => {
  const kickoff = "2026-06-30T18:00:00.000Z";
  const title = "Example Athletic v Sample United";
  const { planId, fixture } = await confirmFixturePlan(title, kickoff);
  await publishFixture(title, "2026-06-30T20:00:00.000Z");
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
  vi.setSystemTime(new Date("2026-06-30T12:00:00Z"));
  await publishFixture(title, kickoff);
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
  const claim = await memoryVenueOperatorStore.claim({
    accountId: "fake-match-operator", venueId: "venue-a", evidenceKind: "phone", evidenceNote: "Test only",
  });
  await memoryVenueOperatorStore.setState(claim.id, "verified", claim.createdAt);
  const response = await propose(new Request("http://localhost/api/operator-proposals", {
    method: "POST", body: JSON.stringify({ venueId: "venue-a", screening: fixture.key }),
  }));
  expect(response.status).toBe(201);
  const { proposal } = await response.json();
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
  await memoryOperatorProposalStore.decide(proposal.id, "accepted");
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
    screeningChanged: false, screeningScheduleChange: null,
  } });
  await memoryWhatsOnListingStore.replaceKind("sport", [], new Date().toISOString());
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
    screeningChanged: false, screeningScheduleChange: null,
  } });
});

it("returns a warning to concurrent guests when the fixture moves", async () => {
  const title = "Example Athletic v Sample United";
  const { planId } = await confirmFixturePlan(title, "2026-06-30T18:00:00.000Z");
  await publishFixture(title, "2026-06-30T20:00:00.000Z");
  const results = await Promise.all([readPlanShortlist(planId), readPlanShortlist(planId)]);
  for (const result of results) expect(result).toMatchObject({ status: "found", view: {
    screeningChanged: true, screeningScheduleChange: { kickoff: "2026-06-30T20:00:00.000Z" },
  } });
});

it.each(["2026-06-30T16:00:00.000Z", "2026-06-30T20:00:00.000Z"])(
  "keeps the pub's renewed confirmation for %s across catalogue removal", async (newKickoff) => {
    const kickoff = "2026-06-30T18:00:00.000Z";
    const title = "Example Athletic v Sample United";
    const { planId, token } = await confirmFixturePlan(title, kickoff);
    const replacement = await publishFixture(title, newKickoff);
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
    const proposal = await memoryOperatorProposalStore.create({
      venueId: "venue-a", accountId: "fake-match-operator", type: "event",
      payload: { screening: replacement.key, title: `Showing ${title}`, startsAt: replacement.kickoff },
    });
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
    await memoryOperatorProposalStore.decide(proposal.id, "accepted");
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
      screeningChanged: false, screeningScheduleChange: { kickoff: replacement.kickoff }, confirmed: { startTime: kickoff },
    } });
    vi.setSystemTime(new Date("2026-06-30T20:15:00Z"));
    await memoryWhatsOnListingStore.replaceKind("sport", [], new Date().toISOString());
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
      screeningChanged: false, screeningScheduleChange: { kickoff: newKickoff }, confirmed: { startTime: kickoff },
    } });
    const guest = await guestShortlist(new Request(`http://localhost/api/invite/${token}/vote`, { headers: signedInAs("user-shortlistguest") }), { params: Promise.resolve({ token }) });
    expect(await guest.json()).toMatchObject({ shortlist: {
      screeningChanged: false, screeningScheduleChange: { kickoff: newKickoff },
    } });
    await memoryOperatorProposalStore.decide(proposal.id, "declined");
    expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: true } });
  },
);

it("detects a time change on the first read after the original kick-off", async () => {
  const title = "Example Athletic v Sample United";
  const { planId } = await confirmFixturePlan(title, "2026-06-30T18:00:00.000Z");
  await publishFixture(title, "2026-06-30T20:00:00.000Z");
  vi.setSystemTime(new Date("2026-06-30T18:15:00Z"));
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: {
    screeningChanged: true, screeningScheduleChange: { kickoff: "2026-06-30T20:00:00.000Z" },
  } });
});

it("keeps an unchanged in-progress screening confirmed", async () => {
  const { planId } = await confirmFixturePlan("Example Athletic v Sample United", "2026-06-30T18:00:00.000Z");
  vi.setSystemTime(new Date("2026-06-30T18:15:00Z"));
  expect(await readPlanShortlist(planId)).toMatchObject({ status: "found", view: { screeningChanged: false } });
});
afterEach(() => {
  vi.useRealTimers();
  __resetMemoryPlans();
});

describe("shortlist creation recovers a lost response from submitted intent", () => {
  it.each(["old price", "unavailable pub"])("returns the saved Plan and organiser capability after an %s", async (change) => {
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
    if (source.available) expect(current[0]?.listedPint?.priceGbp).toBe(5);
    else expect(current).toEqual([]);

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
    expect(visible.status === "found" && visible.view.options[0]?.listedPint?.priceGbp).toBe(5);
    const fresh = await create("new-shortlist-request");
    expect(fresh.status).toBe(source.available ? 201 : 409);
    if (source.available) {
      const freshBody = await fresh.json() as { planId: string };
      const freshView = await readPlanShortlist(freshBody.planId);
      expect(freshView.status === "found" && freshView.view.options[0]?.listedPint?.priceGbp).toBe(5);
    }
  });

  it("offers a listed pint when neither the pin nor the detail row records a read day", async () => {
    source.undated = true;
    const filters = shortlistFilters(new URLSearchParams(input.shortlist.filters));
    if (!filters) throw new Error("Invalid fixture filters");
    const [option] = await shortlistCandidates(filters);
    expect(option?.listedPint).toMatchObject({ priceGbp: 5, pintName: "Lager", observedOn: null });
    expect(option?.reasons).toContain("Listed pint meets the per-pint limit");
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

  it("names the organiser from the signed-in account and gives that account the host seat", async () => {
    const response = await create("account-named-shortlist");
    expect(response.status).toBe(201);
    const { planId } = await response.json() as { planId: string };
    const state = await planStateResult(planId);
    expect(state.ok && state.plan?.crew[0]?.name).toBe("@test_host");
    expect(memoryPlanHostUserId(planId)).toBe("test-host");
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
  await memoryVenueOperatorStore.setState(claim.id, "verified", claim.createdAt);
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
  const guest = await guestShortlist(new Request(`http://localhost/api/invite/${token}/vote`, { headers: signedInAs("user-shortlistguest") }), {
    params: Promise.resolve({ token }),
  });
  expect(guest.status).toBe(200);
  expect(await guest.json()).toMatchObject({ shortlist: { screeningChanged: true } });
});


it("requires a claimed account for shortlist votes and personal reads", async () => {
  const created = await create("vote-account");
  const { planId } = await created.json();
  const shortlist = await readPlanShortlist(planId);
  if (shortlist.status !== "found") throw new Error("Missing test shortlist");
  const token = shortlist.inviteToken;
  const context = { params: Promise.resolve({ token }) };
  const request = (headers: Record<string, string>, method = "GET") => new Request(`http://localhost/api/invite/${token}/vote`, {
    method, headers, ...(method === "POST" ? { body: JSON.stringify({ venueId: "venue-a" }) } : {}),
  });
  expect((await guestShortlist(request({}), context)).status).toBe(401);
  expect((await voteShortlist(request({ "x-invite-voter": "anonymous-device-id" }, "POST"), context)).status).toBe(401);
  expect((await guestShortlist(request(signedInAs("unclaimed")), context)).status).toBe(403);
  expect((await voteShortlist(request(signedInAs("unclaimed"), "POST"), context)).status).toBe(403);
  const account = signedInAs("user-shortlistguest");
  expect((await voteShortlist(request(account, "POST"), context)).status).toBe(200);
  expect(await (await guestShortlist(request(account), context)).json()).toMatchObject({ shortlist: { myVote: "venue-a" } });
  const other = await accountWithHandle("anotherguest");
  expect(await (await guestShortlist(request(other), context)).json()).toMatchObject({ shortlist: { myVote: null } });
});

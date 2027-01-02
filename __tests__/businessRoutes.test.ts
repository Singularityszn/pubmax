// PubMaxx for Business reads: an account sees its own pubs, and only a verified operator reads a pub's figures.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { DELETE as endNight, GET as readNights } from "@/app/api/business/nights/route";
import { GET as readPrices } from "@/app/api/business/prices/route";
import { GET as readPubs } from "@/app/api/business/pubs/route";
import { GET as readSummary } from "@/app/api/business/summary/route";
import { GET as tableRequests, PATCH as answerRequest } from "@/app/api/table-requests/route";
import { POST as propose } from "@/app/api/operator-proposals/route";
import { GET as searchPubs } from "@/app/api/venue-search/route";
import { POST as fileClaim } from "@/app/api/venue-operators/claim/route";
import { priceCorrection, readTypedPrice } from "@/lib/businessPrices";
import { summariseBusiness, type VenueCountRow } from "@/lib/businessSummary";
import { drivesMap, mapCandidateOf, pubActor } from "@/lib/communityPrice";
import {
  __resetCommunityPrices, listCommunityPriceObservationsForActor, memoryCommunityPriceStore, readCommunityPrices, submitCommunityPrice,
} from "@/lib/communityPriceStore";
import { PUB_SENT_SOURCE } from "@/lib/crawlPriceEvidence";
import { readLoggedPints } from "@/lib/loggedPints.server";
import { londonDayKey } from "@/lib/londonHour";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetOperatorFacts, operatorFactsStore } from "@/lib/operatorFactsStore";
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
  __resetOperatorFacts();
  __resetCommunityPrices();
  vi.stubEnv("ADMIN_TOKEN", "test-admin-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("PubMaxx for Business reads", () => {
  it("refuses a caller with no account", async () => {
    expect((await pubs()).status).toBe(401);
    expect((await summary("venue-crown")).status).toBe(401);
  });

  it("offers review to the business admin without giving them a pub or its private figures", async () => {
    const adminId = "00000000-0000-4000-8000-0000000000a1";
    vi.stubEnv("BUSINESS_ADMIN_ACCOUNT_ID", adminId);
    await claim("alice", "venue-crown", "verified");
    state.caller = adminId;
    expect(await (await pubs()).json()).toEqual({ pubs: [], canReviewClaims: true });
    expect((await summary("venue-crown")).status).toBe(403);
    state.caller = "alice";
    expect((await (await pubs()).json()).canReviewClaims).toBeFalsy();
  });

  it("lists only the caller's own pubs with the state of each claim", async () => {
    await claim("alice", "venue-crown", "verified");
    await claim("alice", "venue-lamb");
    await claim("bob", "venue-lamb", "verified");
    state.caller = "alice";
    const body = await (await pubs()).json();
    expect(body.pubs).toHaveLength(2);
    expect(body.pubs).toEqual(expect.arrayContaining([
      { venueId: "venue-crown", name: "The Crown", area: "Camden", state: "verified", sentAt: expect.any(String) },
      { venueId: "venue-lamb", name: "The Lamb", area: "Camden", state: "pending", sentAt: expect.any(String) },
    ]));
  });

  it("tells the owner why we said no, and drops the reason once they send something else", async () => {
    const store = venueOperatorsStore();
    const evidence = { accountId: "alice", venueId: "venue-crown", evidenceKind: "phone", evidenceNote: "Ring the bar" } as const;
    const filed = await store.claim(evidence);
    await store.setState(filed.id, "rejected", filed.createdAt, "That number did not ring");
    state.caller = "alice";
    expect((await (await pubs()).json()).pubs).toMatchObject([{ state: "rejected", reason: "That number did not ring" }]);
    await store.claim(evidence);
    const [pub] = (await (await pubs()).json()).pubs;
    expect(pub.state).toBe("pending");
    expect(pub).not.toHaveProperty("reason");
  });

  it("lists a town's own pubs when a picker search names the town", async () => {
    for (const [town, code] of [["Penzance", "TR18"], ["Brighton", "BN1"]] as const) {
      const result = await searchPubs(new Request(`https://pubmaxxing.com/api/venue-search?scope=pub-comparison&q=${town}`));
      const [first, second] = (await result.json()).venues;
      expect([first.area, second.area]).toEqual([expect.stringContaining(code), expect.stringContaining(code)]);
    }
    const oaks = await searchPubs(new Request("https://pubmaxxing.com/api/venue-search?scope=pub-comparison&q=Royal%20Oak"));
    const names = (await oaks.json()).venues.map(({ name }: { name: string }) => name);
    expect(names.slice(0, 6).every((name: string) => name.includes("Royal Oak"))).toBe(true);
  });

  it("finds the same Belfast and Dublin branches in claim search and after a pending claim", async () => {
    state.caller = "alice";
    const submit = (venueId: string) => fileClaim(new Request("https://pubmaxxing.com/api/venue-operators/claim", {
      method: "POST", body: JSON.stringify({ venueId, evidenceKind: "document", evidenceNote: "Lease on file" }),
    }));
    for (const [query, id, code] of [
      ["Belfast Empire", "venue-uk-w480852126", "BT7 1JQ"],
      ["Temple Bar Dublin", "venue-ie-w294962764", "D02 N725"],
    ] as const) {
      const result = await searchPubs(new Request("https://pubmaxxing.com/api/venue-search?scope=business&q=" + encodeURIComponent(query)));
      const [match] = (await result.json()).venues;
      expect(match).toMatchObject({ id, area: expect.stringContaining(code) });
      expect((await submit(id)).status).toBe(201);
      await expect((await pubs()).json()).resolves.toMatchObject({
        pubs: expect.arrayContaining([{ venueId: id, name: match.name, area: match.area, state: "pending", sentAt: expect.any(String) }]),
      });
      expect((await summary(id)).status).toBe(403);
      const inbox = () => tableRequests(new Request("https://pubmaxxing.com/api/table-requests?venueId=" + id));
      expect((await inbox()).status).toBe(403);
      await claim("alice", id, "verified");
      expect((await inbox()).status).toBe(200);
    }
    expect((await submit("venue-ie-w999999999999")).status).toBe(400);
    state.caller = "bob";
    expect((await (await pubs()).json()).pubs).toEqual([]);
  });

  it("lets the operator of a bar claim it and read its table requests, in London and on the UK map", async () => {
    state.caller = "alice";
    // Lotus Bar in Lambeth, then Horatio's Bar in Brighton.
    for (const id of ["venue-1etf22r", "venue-uk-w139324651"]) {
      const filed = await fileClaim(new Request("https://pubmaxxing.com/api/venue-operators/claim", {
        method: "POST", body: JSON.stringify({ venueId: id, evidenceKind: "phone", evidenceNote: "Ring the bar" }),
      }));
      expect(filed.status).toBe(201);
      expect((await (await pubs()).json()).pubs).toContainEqual(expect.objectContaining({ venueId: id, state: "pending" }));
      await claim("alice", id, "verified");
      expect((await tableRequests(new Request("https://pubmaxxing.com/api/table-requests?venueId=" + id))).status).toBe(200);
    }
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
});

const decide = (action: "accept" | "decline", id: string) => propose(new Request("https://pubmaxxing.com/api/operator-proposals", {
  method: "POST", headers: { "x-admin-token": "test-admin-secret" }, body: JSON.stringify({ action, id }),
}));

describe("What a pub puts on", () => {
  it("lets only the pub's own operator end its deal, and the deal leaves drinkers at once", async () => {
    const pub = "venue-crown";
    const nights = async () => (await (await readNights(new Request(`https://pubmaxxing.com/api/business/nights?venueId=${pub}`))).json()).nights;
    const end = (venueId: string, id: string, reason: string) => endNight(new Request("https://pubmaxxing.com/api/business/nights", {
      method: "DELETE", body: JSON.stringify({ venueId, id, reason }),
    }));
    const file = async (body: object) => (await (await propose(new Request("https://pubmaxxing.com/api/operator-proposals", {
      method: "POST", body: JSON.stringify({ venueId: pub, ...body }),
    }))).json()).proposal.id as string;
    const shown = async () => (await operatorFactsStore().listPublishedForVenue(pub)).facts.map((fact) => fact.proposalId);
    await claim("alice", pub, "verified");
    await claim("bob", "venue-lamb", "verified");
    state.caller = "alice";
    const onDate = londonDayKey(Date.now() + 86_400_000);
    const deal = await file({ type: "offer", payload: { title: "£4 pints of bitter", body: "5pm to 7pm", onDate, oneDay: true } });
    const price = await file(priceCorrection("Estrella, pint", 6.2));
    // The pub's own dated deal shows at once, with no accept.
    expect(await nights()).toMatchObject([{ id: deal, kind: "deal", state: "live", why: null }]);
    expect(await shown()).toEqual([deal]);

    state.caller = "bob";
    expect((await end(pub, deal, "run-out")).status).toBe(403);
    expect((await end("venue-lamb", deal, "run-out")).status).toBe(404);
    state.caller = "alice";
    expect((await end(pub, price, "wrong-price")).status).toBe(404);
    expect((await end(pub, deal, "off")).status).toBe(404);
    expect((await end(pub, deal, "because")).status).toBe(400);
    expect(await shown()).toEqual([deal]);

    expect((await end(pub, deal, "run-out")).status).toBe(200);
    expect(await shown()).toEqual([]);
    expect(await nights()).toMatchObject([{ id: deal, state: "withdrawn", why: "We’ve run out" }]);
    expect((await end(pub, deal, "run-out")).status).toBe(404);
    expect((await operatorProposalsStore().find(price))?.status).toBe("pending");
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
    expect((await decide("accept", filed!.id)).status).toBe(200);
    expect((await prices()).body).toMatchObject({
      drinks: expect.arrayContaining([{ field, price: 6.2 }]), sent: [{ field, price: 6.2, status: "accepted" }],
    });
    expect(await readLoggedPints()).toMatchObject([{ venueId: pub, publisher: PUB_SENT_SOURCE, confirmed: true }]);
  });

  it("keeps a Dublin price in euros from editing through approval, and rejects a pound correction", async () => {
    const venueId = "venue-ie-w294962764";
    const field = "Guinness, pint";
    const send = (body: string) => propose(new Request("https://pubmaxxing.com/api/operator-proposals", {
      method: "POST", body: JSON.stringify({ venueId, type: "correction", payload: { field, body } }),
    }));
    const prices = async () => (await readPrices(new Request("https://pubmaxxing.com/api/business/prices?venueId=" + venueId))).json();
    await claim("alice", venueId, "verified");
    state.caller = "alice";
    expect((await prices()).drinks).toContainEqual({ field, price: 8.63 });
    expect(readTypedPrice("€6.20", "EUR")).toBe(6.2);
    expect(readTypedPrice("€6,20", "EUR")).toBe(6.2);
    expect(readTypedPrice("£6.20", "EUR")).toBeNull();
    expect(readTypedPrice("€6.20", "GBP")).toBeNull();
    expect((await send("£6.20")).status).toBe(400);
    const response = await send(priceCorrection(field, 6.2, "EUR").payload.body);
    expect(response.status).toBe(201);
    const { proposal } = await response.json();
    expect((await prices()).sent).toEqual([{ field, price: 6.2, status: "pending" }]);
    expect((await decide("accept", proposal.id)).status).toBe(200);
    expect((await prices()).drinks).toContainEqual({ field, price: 6.2 });
    expect(await readLoggedPints()).toMatchObject([{ venueId, price: 6.2, confirmed: true }]);
  });

  it("puts the pub's cheapest approved pint on the map until two newer drinkers agree on another", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pub = "venue-uk-n1";
    const later = () => vi.setSystemTime(Date.now() + 60_000);
    const file = async (field: string, price: number) =>
      (await operatorProposalsStore().create({ venueId: pub, accountId: "alice", ...priceCorrection(field, price) })).id;
    const onMap = async () => {
      later();
      const [row] = await readCommunityPrices(pub);
      const candidate = row && mapCandidateOf(row);
      return candidate && drivesMap(candidate) ? candidate.priceGbp : null;
    };
    const lager = await file("Harp, pint", 5.4);
    const guinness = await file("Guinness, pint", 6.2);
    await decide("accept", await file("House red, 175 ml", 4.1));
    await decide("accept", await file("Aspall Cyder, pint", 4.3));
    expect(await onMap()).toBeNull();

    await decide("accept", guinness);
    expect(await onMap()).toBe(6.2);
    await decide("accept", lager);
    expect(await onMap()).toBe(5.4);
    await decide("decline", lager);
    expect(await onMap()).toBe(6.2);

    await submitCommunityPrice({ venueId: pub, drinkCategory: "beer", priceGbp: 6.4, actor: "anon:3" });
    expect(await onMap()).toBe(6.2);
    await submitCommunityPrice({ venueId: pub, drinkCategory: "beer", priceGbp: 5, actor: "anon:1" });
    expect(await onMap()).toBe(6.2);
    await submitCommunityPrice({ venueId: pub, drinkCategory: "beer", priceGbp: 5, actor: "anon:2" });
    expect(await onMap()).toBe(5);

    await decide("decline", guinness);
    expect(await listCommunityPriceObservationsForActor(pubActor(pub), 5)).toMatchObject({ observations: [{ hidden: true }] });
    await decide("accept", await file("Guinness, pint", 5.9));
    expect(await listCommunityPriceObservationsForActor(pubActor(pub), 5)).toMatchObject({ observations: [{ hidden: false, priceGbp: 5.9 }] });
  });

  it("answers a failed map save as an error, and the same decision again finishes it", async () => {
    const pub = "venue-uk-n1";
    const { id } = await operatorProposalsStore().create({ venueId: pub, accountId: "alice", ...priceCorrection("Guinness, pint", 6.2) });
    vi.spyOn(memoryCommunityPriceStore, "submit").mockResolvedValueOnce({ price: null, failed: true });
    expect((await decide("accept", id)).status).toBe(503);
    expect(await readCommunityPrices(pub)).toEqual([]);
    expect((await decide("accept", id)).status).toBe(200);
    expect(await readCommunityPrices(pub)).toMatchObject([{ priceGbp: 6.2, fromPub: true }]);
  });
});

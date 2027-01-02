import { describe, expect, it } from "vitest";

import { parsePlanDraft, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { initialPlanManualArrivalStops, namePlanStopsFromPubList, resolvePlanManualArrival } from "@/lib/planManualArrival";

describe("parsePlanDraft", () => {
  it("keeps a full crawl intact when a pub page sends a new or duplicate stop", () => {
    const draft = {
      title: "Friday crawl", creatorName: "Captain", startTime: "", conciergeQuery: "",
      cityId: "london" as const, entryMode: "manual" as const,
      stops: Array.from({ length: MAX_PLAN_STOP_COUNT }, (_, key) => ({ key, venueId: `venue-${key}`, venueName: `Pub ${key}` })),
    };
    const arrive = (acceptedVenueId: string) => resolvePlanManualArrival({
      requested: true, recoveredDraft: draft, handoff: null,
      planningIntent: { version: 1, source: "map-search", cityId: "london", acceptedVenueId,
        acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
        acceptedAt: "2026-07-24T18:00:00.000Z", expiresAt: "2026-07-24T20:00:00.000Z" },
    });
    const extra = arrive("venue-extra");
    expect(extra.draft).toBe(draft);
    expect(extra.active).toBe(false);
    expect(extra.rejectedIntent?.acceptedVenueId).toBe("venue-extra");
    expect(extra.notice).toContain(String(MAX_PLAN_STOP_COUNT));
    const existing = arrive("venue-0");
    expect(existing.draft).toBe(draft);
    expect(existing.notice).toBeNull();
  });

  it("names the arriving pub from the record fetched for that id and from no other", () => {
    const draft = {
      title: "Friday crawl", creatorName: "Captain", startTime: "", conciergeQuery: "",
      cityId: "london" as const, entryMode: "manual" as const,
      stops: [{ key: 1, venueId: "venue-0", venueName: "Pub 0" }],
    };
    const lastStop = (arrivedPub: { id: string; name: string } | null, recoveredDraft: typeof draft | null = null) => {
      const arrival = resolvePlanManualArrival({
        requested: true, recoveredDraft, handoff: null, arrivedPub,
        planningIntent: { version: 1, source: "map-search", cityId: "london", acceptedVenueId: "venue-a",
          acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
          acceptedAt: "2026-07-24T18:00:00.000Z", expiresAt: "2026-07-24T20:00:00.000Z" },
      });
      return initialPlanManualArrivalStops({ routeStops: null, recoveredDraft, arrival, arrivedPub }).at(-1);
    };
    for (const saved of [null, draft]) {
      expect(lastStop({ id: "venue-a", name: " Arnos Arms " }, saved)).toMatchObject({ venueId: "venue-a", venueName: "Arnos Arms" });
      expect(lastStop({ id: "venue-b", name: "Another Pub" }, saved)).toMatchObject({ venueId: "venue-a", venueName: "" });
      expect(lastStop(null, saved)).toMatchObject({ venueId: "venue-a", venueName: "" });
    }
    // The city's pub list then decides: it corrects the record's name, and no other name.
    const venues = [{ id: "venue-a", name: "The Arnos Arms" }, { id: "venue-0", name: "Renamed 0" }];
    const named = (venueName: string, arrivedPub: { id: string; name: string } | null, manualMapArrival = true) => {
      const stops = [{ venueId: "venue-0", venueName: "Pub 0" }, { venueId: "venue-a", venueName }];
      const next = namePlanStopsFromPubList({ stops, venues, arrivedPub, manualMapArrival, heldVenueId: null });
      return next === stops ? "unchanged" : next.map((stop) => stop.venueName).join(", ");
    };
    expect(named("Arnos Arms", { id: "venue-a", name: " Arnos Arms " })).toBe("Pub 0, The Arnos Arms");
    expect(named("", null)).toBe("Pub 0, The Arnos Arms");
    expect(named("Arnos Arms", null)).toBe("unchanged");
    expect(named("Arnos Arms", { id: "venue-b", name: "Arnos Arms" })).toBe("unchanged");
    expect(named("The Arnos Arms", { id: "venue-a", name: "The Arnos Arms" })).toBe("unchanged");
    expect(named("", null, false)).toBe("unchanged");
  });

  it("explains a cross-city map arrival and keeps the existing draft unchanged", () => {
    const draft = {
      title: "Manchester crawl", creatorName: "Captain", startTime: "", conciergeQuery: "",
      cityId: "manchester" as const, entryMode: "manual" as const,
      stops: [{ key: 1, venueId: "mcr-1", venueName: "The Briton's Protection" }],
    };
    const arrival = resolvePlanManualArrival({
      requested: true,
      planningIntent: {
        version: 1, source: "map-search", cityId: "london", acceptedVenueId: "ldn-1",
        acceptedArea: null, startsAt: null,
        displayEvidence: { kind: "directory", observedAt: null },
        acceptedAt: "2026-07-24T18:00:00.000Z", expiresAt: "2026-07-24T20:00:00.000Z",
      },
      recoveredDraft: draft,
      handoff: null,
    });
    expect(arrival).toEqual({
      active: false,
      acceptedVenueId: null,
      cityId: null,
      draft,
      intent: null,
      rejectedIntent: expect.objectContaining({ acceptedVenueId: "ldn-1" }),
      rejectedVenueId: "ldn-1",
      notice: "That pub is in London. Your plan is in Manchester, so we didn’t add it.",
    });
    expect(arrival.draft).toBe(draft);
  });

  it("does not reopen the pub builder over a route already generated from the map pub", () => {
    const draft = {
      title: "Clapham", creatorName: "", startTime: "", conciergeQuery: "", cityId: "london" as const,
      stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }, { key: 2, venueId: "venue-b", venueName: "Pub B" }],
    };
    const arrive = (entryMode: "manual" | undefined, unedited: boolean, acceptedVenueId?: string) => resolvePlanManualArrival({
      requested: true, recoveredDraft: { ...draft, entryMode }, recoveredRoute: { stops: draft.stops, unedited },
      planningIntent: acceptedVenueId ? { version: 1, source: "map-search", cityId: "london", acceptedVenueId,
        acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
        acceptedAt: "2026-07-24T18:00:00.000Z", expiresAt: "2026-07-24T20:00:00.000Z" } : null,
      handoff: { heldVenueId: "venue-a", acceptedAnchor: { source: "map-search", cityId: "london" } },
    });
    expect(arrive(undefined, true).active).toBe(false);
    expect(arrive("manual", true).active).toBe(false);
    expect(arrive("manual", false).active).toBe(true);
    const repeated = arrive("manual", true, "venue-b");
    expect(repeated).toMatchObject({ active: false, intent: null, rejectedVenueId: "venue-b", notice: "That pub is already on your plan." });
    expect(repeated.draft?.stops).toEqual(draft.stops);
    expect(arrive("manual", false, "venue-b")).toMatchObject({ active: true, notice: repeated.notice });
    expect(arrive("manual", true, "venue-c")).toMatchObject({ active: true, notice: null });
  });

  it("remembers whether the person picked the start, and still opens a draft that never said", () => {
    const items = new Map<string, string>();
    const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); } };
    const draft = { title: "Crawl", creatorName: "", startTime: "2026-07-24T23:30", conciergeQuery: "", stops: [{ key: 1, venueId: "venue-a", venueName: "A" }] };
    const now = Date.parse("2026-07-24T18:00:00.000Z");
    for (const said of [{ startPicked: true }, { startPicked: false }, {}]) {
      items.clear();
      expect(writePlanDraftEnvelope({ ...draft, ...said }, "manual", storage, now)).toMatchObject({ v1: true, v2: true });
      expect(readPlanDraftEnvelope(storage, now)?.draft).toEqual({ ...draft, ...said });
    }
    expect(parsePlanDraft(JSON.stringify({ ...draft, startPicked: "yes" }), now)).toEqual(draft);
  });

  it("recovers bounded editable plan fields", () => {
    const draft = parsePlanDraft(JSON.stringify({
      title: "Friday side quest",
      creatorName: "K",
      startTime: "2026-07-17T18:00",
      conciergeQuery: "Cheap jazz near Soho",
      stops: [{ key: 1, venueId: "v1", venueName: "The Example" }],
    }));

    expect(draft).toMatchObject({
      title: "Friday side quest",
      creatorName: "K",
      conciergeQuery: "Cheap jazz near Soho",
    });
    expect(draft?.stops).toHaveLength(1);
  });
});

it.each([
  undefined, {}, { savedAt: "yesterday", operationKey: "operation-1" },
  { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "" },
  { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "x".repeat(121) },
  { savedAt: "2026-11-03T12:00:00.000Z", operationKey: " operation-1" },
  { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "operation-1", proof: "unexpected" },
])("keeps editable work when an optional route reference is invalid: %j", (routeReference) => {
  const now = Date.parse("2026-11-03T12:00:01.000Z");
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  writePlanDraftEnvelope({ title: "Night", creatorName: "Captain", startTime: "", conciergeQuery: "", stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }] }, "manual", storage, now);
  const envelope = JSON.parse(values.get("pubmax:plan-draft:v2")!);
  envelope.draft.routeReference = routeReference;
  values.set("pubmax:plan-draft:v2", JSON.stringify(envelope));
  const restored = readPlanDraftEnvelope(storage, now);
  expect(restored).toMatchObject({ storageVersion: 2, draft: { title: "Night", stops: [{ venueId: "venue-a" }] } });
  expect(restored?.draft).not.toHaveProperty("routeReference");
  expect(parsePlanDraft(JSON.stringify(envelope.draft), now)).not.toHaveProperty("routeReference");
});

it.each([null, { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "operation-1" }])("round trips route authority or explicit revocation: %j", (routeReference) => {
  const now = Date.parse("2026-11-03T12:00:01.000Z");
  const draft = { title: "Night", creatorName: "Captain", startTime: "", conciergeQuery: "", stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }], routeReference };
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  expect(writePlanDraftEnvelope(draft, "manual", storage, now)).toMatchObject({ v1: true, v2: true });
  expect(readPlanDraftEnvelope(storage, now)?.draft).toEqual(draft);
  expect(parsePlanDraft(values.get("pubmaxx:plan-draft:v1")!, now)).toEqual(draft);
});

it.each([
  undefined, null, { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "operation-1" },
])("preserves request ownership after acceptance expires: %j", (routeReference) => {
  const now = Date.parse("2026-11-03T12:00:00.000Z");
  const request = {
    title: "Our night", creatorName: "Captain", startTime: "2026-11-03T19:00",
    conciergeQuery: "Three pubs in Clapham", requestedStopCount: 3 as const,
    requestedStopCountSource: "text" as const,
    stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
    ...(routeReference !== undefined ? { routeReference } : {}),
  };
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  writePlanDraftEnvelope({ ...request, acceptedAnchor: {
    venueId: "venue-a", source: "near", cityId: "london", acceptedArea: null, startsAt: null,
    expiresAt: "2026-11-03T12:01:00.000Z",
  } }, "planning-intent", storage, now);
  expect(readPlanDraftEnvelope(storage, now + 60_000)?.draft).toEqual(request);
  expect(parsePlanDraft(values.get("pubmaxx:plan-draft:v1")!, now + 60_000)).toEqual(request);
});

describe("request drafts without stops", () => {
  const now = Date.parse("2026-11-03T12:00:00.000Z");
  const draft = { title: "Our night out", creatorName: "", startTime: "", conciergeQuery: "Quiet in Soho for 4 today at 19:00", stops: [] };
  const storage = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  };

  it("writes and reads text, then a count, then an explicit empty description", () => {
    const session = storage();
    expect(writePlanDraftEnvelope(draft, "manual", session, now)).toMatchObject({ v1: true, v2: true });
    expect(readPlanDraftEnvelope(session, now)).toMatchObject({ savedAt: new Date(now).toISOString(), draft });
    const counted = { ...draft, requestedStopCount: 2 as const, requestedStopCountSource: "picker" as const };
    expect(writePlanDraftEnvelope(counted, "manual", session, now + 1)).toMatchObject({ v1: true, v2: true });
    expect(readPlanDraftEnvelope(session, now + 1)?.draft).toEqual(counted);
    const cleared = { ...counted, conciergeQuery: "", routeReference: null };
    expect(writePlanDraftEnvelope(cleared, "manual", session, now + 2)).toMatchObject({ v1: true, v2: true });
    expect(readPlanDraftEnvelope(session, now + 2)?.draft).toEqual(cleared);
    expect(parsePlanDraft(session.getItem("pubmaxx:plan-draft:v1"), now + 2)).toEqual(cleared);
  });

  it("does not grant an anchor or generated route to a zero-stop request", () => {
    const session = storage();
    const anchor = { venueId: "pub", source: "near" as const, cityId: "manchester" as const, acceptedArea: null, startsAt: null, expiresAt: new Date(now + 60_000).toISOString() };
    const reference = { savedAt: new Date(now).toISOString(), operationKey: "old-operation" };
    expect(writePlanDraftEnvelope({ ...draft, acceptedAnchor: anchor }, "manual", session, now)).toMatchObject({ v1: false, v2: false });
    expect(writePlanDraftEnvelope({ ...draft, routeReference: reference }, "manual", session, now)).toMatchObject({ v1: false, v2: false });
    expect(readPlanDraftEnvelope(session, now)).toBeNull();
    const legacy = parsePlanDraft(JSON.stringify({ ...draft, groundingProof: "forged" }), now);
    expect(legacy).not.toHaveProperty("groundingProof");
    expect(legacy?.stops).toEqual([]);
  });
});

describe("provisional Stop 1 requests", () => {
  const now = Date.parse("2026-11-03T12:00:00.000Z");
  const v1 = "pubmaxx:plan-draft:v1";
  const v2 = "pubmax:plan-draft:v2";
  const request = {
    title: "Our night out", creatorName: "Captain", startTime: "", conciergeQuery: "",
    stops: [{ key: 1, venueId: "pub-a", venueName: "Pub A" }],
    provisionalStop: true as const, routeReference: null,
  };

  it.each([false, true])("round trips a released provisional pub when V2 refusal is %s", (refuseV2) => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refuseV2 && key === v2) throw new Error("blocked");
        values.set(key, value);
      },
    };
    expect(writePlanDraftEnvelope(request, "manual", storage, now)).toMatchObject({ v1: true, v2: !refuseV2 });
    const written = { ...request, provisionalSavedAt: new Date(now).toISOString() };
    expect(parsePlanDraft(values.get(v1) ?? null, now)).toEqual(written);
    expect(readPlanDraftEnvelope(storage, now)).toMatchObject({
      legacy: refuseV2, savedAt: refuseV2 ? null : written.provisionalSavedAt, draft: written,
    });
    if (!refuseV2) expect(JSON.parse(values.get(v2)!)).toMatchObject({ savedAt: written.provisionalSavedAt, draft: written });
    expect(values.has(v2)).toBe(!refuseV2);
  });
});

describe("confirmed legacy prerequisite for Plan metadata writes", () => {
  const v1 = "pubmaxx:plan-draft:v1";
  const v2 = "pubmax:plan-draft:v2";
  const now = Date.parse("2026-11-03T12:00:00.000Z");
  const draft = { title: "Night", creatorName: "Captain", startTime: "", conciergeQuery: "", stops: [] };
  const edited = { ...draft, title: "Our later night", stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }] };

  it.each([
    { lane: "V1 refused", refuse: [v1], discard: false, requireV1: true, attempts: [v1], result: { v1: false, v2: false } },
    { lane: "V2 refused", refuse: [v2], discard: false, requireV1: true, attempts: [v1, v2], result: { v1: true, v2: false } },
    { lane: "both refused", refuse: [v1, v2], discard: false, requireV1: true, attempts: [v1], result: { v1: false, v2: false } },
    { lane: "V1 discarded", refuse: [], discard: true, requireV1: true, attempts: [v1], result: { v1: false, v2: false } },
    { lane: "both writable", refuse: [], discard: false, requireV1: true, attempts: [v1, v2], result: { v1: true, v2: true } },
    { lane: "default V1 refused", refuse: [v1], discard: false, requireV1: false, attempts: [v1, v2], result: { v1: false, v2: true } },
  ])("keeps both draft records consistent with the attempt when $lane", ({ refuse, discard, requireV1, attempts, result }) => {
    const values = new Map<string, string>();
    const writes: string[] = [];
    let editing = false;
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        writes.push(key);
        if (editing && refuse.includes(key)) throw new DOMException("Storage is full", "QuotaExceededError");
        if (editing && discard && key === v1) return;
        values.set(key, value);
      },
    };
    expect(writePlanDraftEnvelope(draft, "manual", storage, now)).toMatchObject({ v1: true, v2: true });
    const oldV1 = storage.getItem(v1);
    const oldV2 = storage.getItem(v2);
    writes.length = 0;
    editing = true;

    expect(writePlanDraftEnvelope(edited, "manual", storage, now + 1, requireV1 ? { requireV1 } : undefined)).toMatchObject(result);
    expect(writes).toEqual(attempts);
    if (result.v1) expect(parsePlanDraft(storage.getItem(v1), now + 1)).toEqual(edited);
    else expect(storage.getItem(v1)).toBe(oldV1);
    if (!result.v2) expect(storage.getItem(v2)).toBe(oldV2);
    expect(readPlanDraftEnvelope(storage, now + 1)?.draft).toEqual(result.v2 ? edited : draft);
  });
});

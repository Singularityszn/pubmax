// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_IDENTITY_CHANGED_EVENT } from "@/lib/deviceAccountIdentity";
import { readPalChatThread, savePalChatThread, clearPalChatThread, palChatMapAnswer, type PalChatEntry } from "@/lib/palChatThread";
import { clearSurfaceCache, SURFACE_CACHE_NAMESPACE, writeSurfaceSnapshot } from "@/lib/surfaceDataCache";
import { refineRoutedAskQuery } from "@/lib/ask/router";
import { resolvePalLocality } from "@/lib/palLocality";
import { palCardHasPriceAttribution } from "@/lib/palChat";
import { palChatResultFromBody } from "@/lib/palChatClient";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import type { AskTurn } from "@/lib/ask/types";

const NOW = Date.parse("2026-10-20T00:00:00Z");
const transcript: AskTurn[] = [{ role: "user", content: "Find me four pubs in Soho" }, { role: "assistant", content: "A listed Soho pub." }];
const entries = (): PalChatEntry[] => [
  { kind: "user", id: "t-7", text: "Find me four pubs in Soho" },
  { kind: "answer", id: "t-8", answer: { status: "answered", message: "A listed Soho pub.", cards: [
    { key: "soho", venueId: "venue-e1srzr", title: "Shakespeares Head (Soho)", place: "Westminster", note: "", price: 6.25, provenance: { kind: "directory", label: "Pint Prices. Source read 2 October 2026.", url: "https://example.com/price" } },
  ] }, locality: null, proposals: [], recall: null },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  clearSurfaceCache();
  sessionStorage.clear();
});
afterEach(() => { clearSurfaceCache(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the current Pal conversation in a tab", () => {
  it("keeps work facts and both actions after reload, but ignores damaged work data", async () => {
    const point = { lat: 51.53, lng: -0.1 };
    const workSpot = {
      ...point, id: "desk-1", name: "Studio", kind: "coworking", kindLabel: "Coworking",
      address: "Angel", source: "osm", wifi: "unknown", laptop: "unknown", internetAccess: [],
      amenityLines: ["Wi-Fi not stated"], walkMinutes: 4, openNow: "unknown",
      verifiedWorkAccess: [{ statement: "Members only", sourceName: "Studio", sourceUrl: "https://example.org/", observedAt: "2026-10-01" }],
      hoursFresh: true, hoursCaption: "Weekdays", hoursRaw: "Mo-Fr 09:00-17:00", observedAt: "2026-10-01",
      finderHref: "/near?mode=desk&patch=islington", directionsHref: venueDirectionsUrl(point, null, { mode: "walking" }),
    };
    const card = { title: "Studio", price: null, venueId: "", workSpot };
    const answer = palChatResultFromBody({ answer: "In Islington", cards: [card], toolsUsed: ["find_desk"] });
    if (answer.status !== "answered") throw new Error("Expected work results");
    expect(answer.cards[0]?.workSpot).toEqual(workSpot);
    const entry: PalChatEntry = { kind: "answer", id: "a", answer, locality: null, proposals: [], recall: null };
    await savePalChatThread("owner-a", [entry], "", NOW, []);
    expect((await readPalChatThread("owner-a"))?.entries[0]).toMatchObject({ answer: { cards: [{ workSpot }] } });

    const damaged = [{ amenityLines: null }, { verifiedWorkAccess: [null] },
      { amenityLines: ["x".repeat(501)] },
      { verifiedWorkAccess: [{ ...workSpot.verifiedWorkAccess[0], statement: "x".repeat(501) }] },
      { finderHref: "//example.org" }, { directionsHref: "https://example.org" }]
      .map((fields) => ({ ...card, workSpot: { ...workSpot, ...fields } }));
    const live = palChatResultFromBody({ answer: "In Islington", cards: damaged });
    writeSurfaceSnapshot("/pal/chat#current-thread-v2/owner-a", {
      version: 2, entries: [{ ...entry, answer: { ...answer, cards: damaged } }], turns: [],
    });
    const restored = (await readPalChatThread("owner-a"))?.entries[0];
    if (live.status !== "answered" || restored?.kind !== "answer") throw new Error("Expected cards");
    for (const result of [live, restored.answer]) {
      expect(result.cards).toHaveLength(damaged.length);
      expect(result.cards.every((item) => item.workSpot === undefined)).toBe(true);
    }
  });
  it("does not restore a cleared conversation through a cancelled pending save", async () => {
    const controller = new AbortController();
    const save = savePalChatThread("owner-a", entries(), "", 0, transcript, controller.signal);
    controller.abort();
    clearPalChatThread("owner-a");
    await save;
    expect(await readPalChatThread("owner-a")).toBeNull();
  });
  it.each(["directory", "citymcp"] as const)("keeps unavailable %s price attribution hidden after reopening", async (kind) => {
    const held = entries();
    const reply = held[1]!;
    if (reply.kind !== "answer") throw new Error("Expected an answer");
    const answer = palChatResultFromBody({ answer: "Prices are unavailable.", cards: [
      { ...reply.answer.cards[0], price: null, priceContext: true, note: "Prices are unavailable.", provenance: { kind, label: "Publisher, read 2 October 2026", url: "https://example.com/price" } },
      { key: "hours", title: "Opening hours", price: null, note: "Opens at noon.", provenance: { kind: "directory", label: "Pub website", url: "https://example.com/hours" } },
      { key: "event", title: "Quiz", price: null, note: "Quiz tonight.", provenance: { kind: "whats-on", label: "Event organiser", url: "https://example.com/event" } },
    ] });
    if (answer.status === "error") throw new Error("Expected an answer");
    reply.answer = answer;
    await savePalChatThread("owner-a", held, "conv_returntest1", NOW, transcript);
    const restored = (await readPalChatThread("owner-a"))!.entries[1]!;
    if (restored.kind !== "answer") throw new Error("Expected a restored answer");
    for (const result of [answer, restored.answer]) {
      expect(result.cards[0]).toMatchObject({ price: null, priceContext: true, note: "Prices are unavailable." });
      expect(result.cards.map(palCardHasPriceAttribution)).toEqual([true, false, false]);
      expect(result.cards[1]?.provenance).toEqual({ kind: "directory", label: "Pub website", url: "https://example.com/hours" });
      expect(result.cards[2]?.provenance).toEqual({ kind: "whats-on", label: "Event organiser", url: "https://example.com/event" });
    }
  });
  it.each([undefined, false, "true", 1])("does not treat saved priceContext=%s as a price card", async (priceContext) => {
    const held = entries();
    const reply = held[1]!;
    if (reply.kind !== "answer") throw new Error("Expected an answer");
    writeSurfaceSnapshot("/pal/chat#current-thread-v2/owner-a", {
      version: 2, entries: [{ ...reply, answer: { ...reply.answer, cards: [{ ...reply.answer.cards[0], price: null, priceContext }] } }], turns: [],
    });
    const restored = (await readPalChatThread("owner-a"))!.entries[0]!;
    if (restored.kind !== "answer") throw new Error("Expected a restored answer");
    expect(restored.answer.cards[0]?.priceContext).toBeUndefined();
    expect(palCardHasPriceAttribution(restored.answer.cards[0]!)).toBe(false);
  });
  it("restores sourced facts and the context for the next question", async () => {
    await savePalChatThread("owner-a", entries(), "conv_returntest1", NOW, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries[1]).toMatchObject({ answer: { cards: [{ title: "Shakespeares Head (Soho)", price: 6.25, provenance: { label: "Pint Prices. Source read 2 October 2026." } }] } });
    expect(restored.turns).toEqual([{ role: "user", content: "Find me four pubs in Soho" }, { role: "assistant", content: "A listed Soho pub." }]);
    expect(restored.priorAsks).toEqual(["Find me four pubs in Soho"]);
    expect(restored.conversationId).toBe("conv_returntest1");
  });
  it.each(["search_venues", "propose_plan"] as const)("restores place grounding from the %s tool", async (tool) => {
    const thread = entries();
    const request = thread[0];
    const reply = thread[1];
    if (request?.kind !== "user" || reply?.kind !== "answer") throw new Error("Expected the fixture conversation");
    request.text = "Find pubs near Bank";
    reply.answer.toolsUsed = [tool];
    reply.locality = resolvePalLocality(request.text, null, [tool]);
    await savePalChatThread("owner-a", thread, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries[1]).toMatchObject({ locality: {
      scope: tool === "search_venues" ? "query" : "london-wide",
      label: tool === "search_venues" ? "Bank" : "London",
      grounded: tool === "search_venues",
    } });
  });
  it.each(["search_venues", "propose_plan"] as const)("retains the routed place query across repeated restores for %s", async (tool) => {
    const thread = entries();
    const request = thread[0];
    const reply = thread[1];
    if (request?.kind !== "user" || reply?.kind !== "answer") throw new Error("Expected the fixture conversation");
    request.text = "cheaper";
    reply.answer.routedQuery = "cheaper in Bank";
    reply.answer.toolsUsed = [tool];
    reply.locality = resolvePalLocality(reply.answer.routedQuery, null, [tool]);
    await savePalChatThread("owner-a", thread, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    await savePalChatThread("owner-a", restored.entries, "", 0, restored.turns);
    const restoredAgain = (await readPalChatThread("owner-a"))!;
    for (const saved of [restored, restoredAgain]) {
      expect(saved.entries[1]).toMatchObject({
        answer: { routedQuery: "cheaper in Bank", cards: reply.answer.cards },
        locality: {
          scope: tool === "search_venues" ? "query" : "london-wide",
          label: tool === "search_venues" ? "Bank" : "London",
          grounded: tool === "search_venues",
        },
      });
    }
  });
  it("keeps hours answers ungrounded after restoring their routed query", async () => {
    const thread = entries();
    const request = thread[0];
    const reply = thread[1];
    if (request?.kind !== "user" || reply?.kind !== "answer") throw new Error("Expected the fixture conversation");
    request.text = "opening hours?";
    reply.answer.routedQuery = "What are the opening hours of The Old Bank near Bank?";
    reply.answer.toolsUsed = ["search_venues"];
    await savePalChatThread("owner-a", thread, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries[1]).toMatchObject({ locality: { scope: "london-wide", grounded: false, area: null } });
  });
  it("restores the area after raw refinements exceed the history window", async () => {
    const turns: AskTurn[] = [...transcript];
    for (const budget of [7, 6.8, 6.6, 6.4]) {
      turns.push({ role: "user", content: `Same area, under £${budget} a pint` }, { role: "assistant", content: "Listed choices." });
    }
    await savePalChatThread("owner-a", entries(), "", 0, turns);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.turns).toHaveLength(6);
    const query = refineRoutedAskQuery("Same area, under £6 a pint", restored.priorAsks.at(-1), restored.priorAsks);
    expect(resolvePalLocality(query, null).label).toBe("Soho");
  });
  it("does not give another account or an anonymous viewer the conversation", async () => {
    await savePalChatThread("owner-a", entries(), "", 0, transcript);
    expect(await readPalChatThread("owner-b")).toBeNull();
    expect(await readPalChatThread("anonymous")).toBeNull();
  });
  it("keeps navigation receipts out of the next provider request", async () => {
    const timeline: PalChatEntry[] = [...entries(), { kind: "user", id: "t-9", text: "Take me there" }, {
      kind: "answer", id: "t-10", answer: { status: "answered", message: "Opening the pub", cards: [] }, locality: null, proposals: [], recall: null,
    }];
    await savePalChatThread("owner-a", timeline, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries).toHaveLength(4);
    expect(restored.turns).toEqual(transcript);
    expect(restored.priorAsks).toEqual(["Find me four pubs in Soho"]);
  });
  it("retains menu and event evidence without confirming a pending memory", async () => {
    const request = vi.spyOn(globalThis, "fetch");
    const thread = entries();
    const answer = thread[1];
    if (answer?.kind !== "answer") throw new Error("Expected the fixture answer");
    answer.answer.cards[0]!.when = "2026-10-20T19:00:00Z";
    answer.answer.cards[0]!.confidence = "confirmed";
    answer.answer.cards[0]!.menuEvidence = {
      kind: "published-menu", itemId: "ale", itemName: "Cask ale", menu: "drink", category: "beer", currency: "GBP", serving: "pint",
      caloriesKcal: 180, caloriesProvenance: { source: "Pub menu", licence: "Published menu", observedAt: "2026-10-02", sourceUrl: "https://example.com/menu" },
      dietary: [], dietaryProvenance: null, observedAt: "2026-10-02", source: "Pub menu", sourceUrl: "https://example.com/menu", licence: "Published menu", availability: "unknown",
    };
    answer.proposals = [{ id: "remember:ale", kind: "remember_memory", label: "Remember cask ale", memoryKind: "drink_preference", value: "Cask ale" }];
    await savePalChatThread("owner-a", thread, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries[1]).toMatchObject({
      answer: { cards: [{ when: "2026-10-20T19:00:00Z", confidence: "confirmed", menuEvidence: { caloriesKcal: 180, caloriesProvenance: { sourceUrl: "https://example.com/menu" } } }] },
      proposals: [{ kind: "remember_memory", value: "Cask ale" }],
    });
    expect(request).not.toHaveBeenCalled();
  });
  it("drops the conversation at the existing account boundary", async () => {
    await savePalChatThread("owner-a", entries(), "", 0, transcript);
    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(await readPalChatThread("owner-a")).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
  it("ages out rather than becoming permanent memory", async () => {
    await savePalChatThread("owner-a", entries(), "", 0, transcript);
    vi.advanceTimersByTime(3 * 60_000);
    expect(await readPalChatThread("owner-a")).toBeNull();
  });
  it("starts a fresh provider thread when its correlation id is old or future dated", async () => {
    for (const timestamp of [NOW - 3 * 60_000, NOW + 1]) {
      await savePalChatThread("owner-a", entries(), "conv_returntest1", timestamp, transcript);
      const restored = (await readPalChatThread("owner-a"))!;
      expect(restored.entries).toHaveLength(2);
      expect(restored.conversationId).toBe("");
    }
  });
  it("lets the person explicitly start a new conversation", async () => {
    await savePalChatThread("owner-a", entries(), "", 0, transcript);
    clearPalChatThread("owner-a");
    expect(await readPalChatThread("owner-a")).toBeNull();
  });
  it("rejects damaged tab state and never restores an executable source URL", async () => {
    const unsafe = entries();
    if (unsafe[1]?.kind === "answer") unsafe[1].answer.cards[0]!.provenance.url = "javascript:alert(1)";
    await savePalChatThread("owner-a", unsafe, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(restored.entries[1]?.kind === "answer" && restored.entries[1].answer.cards[0]?.provenance.url).toBeUndefined();
    const storageKey = Object.keys(sessionStorage).find((name) => name.startsWith(SURFACE_CACHE_NAMESPACE))!;
    writeSurfaceSnapshot(storageKey.slice(SURFACE_CACHE_NAMESPACE.length), { version: 2, entries: "damaged", turns: [] });
    expect(await readPalChatThread("owner-a")).toBeNull();
  });
});


describe("the current chat recommendation map", () => {
  it.each(["search_venues", "cheapest_pint_near"] as const)("retains %s across acknowledgements and detail answers, including a tab restore", async (tool) => {
    const timeline = entries();
    const search = timeline[1];
    if (search?.kind !== "answer") throw new Error("Expected the answer fixture");
    search.answer.toolsUsed = [tool];
    timeline.push({ ...search, id: "ack", answer: { status: "empty", message: "You are welcome.", cards: [], toolsUsed: [] } });
    timeline.push({ ...search, id: "detail", answer: { ...search.answer, toolsUsed: ["venue_drinks"] } });
    timeline.push({ ...search, id: "unattested", answer: { status: "answered", message: "Other detail", cards: search.answer.cards } });
    expect(palChatMapAnswer(timeline)?.id).toBe(search.id);
    await savePalChatThread("owner-a", timeline, "", 0, transcript);
    const restored = (await readPalChatThread("owner-a"))!;
    expect(palChatMapAnswer(restored.entries)?.answer.cards[0]?.venueId).toBe("venue-e1srzr");
  });
  it.each(["search_venues", "cheapest_pint_near"] as const)("an empty %s replacement clears the earlier map, including after restore", async (tool) => {
    const timeline = entries();
    const search = timeline[1];
    if (search?.kind !== "answer") throw new Error("Expected the answer fixture");
    search.answer.toolsUsed = [tool];
    timeline.push({ ...search, id: "empty", answer: { status: "empty", message: "Nothing sourced.", cards: [], toolsUsed: [tool] } });
    expect(palChatMapAnswer(timeline)?.answer.cards).toEqual([]);
    await savePalChatThread("owner-a", timeline, "", 0, transcript);
    expect(palChatMapAnswer((await readPalChatThread("owner-a"))!.entries)?.answer.cards).toEqual([]);
  });
});

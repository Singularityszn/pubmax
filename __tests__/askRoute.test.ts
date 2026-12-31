import { VIBE_CHIPS } from "@/lib/vibeChips";
import { NAMED_QUALIFIED_PRICE_REQUESTS, QUALIFIED_PRICE_REQUEST_SAMPLE } from "./fixtures/askPriceSubjects";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { isLimitedMock } = vi.hoisted(() => ({
  isLimitedMock: vi.fn(async () => false),
}));

const { modelLoopMock } = vi.hoisted(() => ({
  modelLoopMock: vi.fn(),
}));

vi.mock("@/lib/serverEnv", () => ({ assertProductionSecrets: () => {} }));

vi.mock("@/lib/ask/modelLoop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ask/modelLoop")>()),
  runAskModelLoop: modelLoopMock,
}));

vi.mock("@/lib/pintDrops", async () => {
  const actual = await vi.importActual<typeof import("@/lib/pintDrops")>(
    "@/lib/pintDrops",
  );
  return { ...actual, isLimited: isLimitedMock };
});

import { offlineFetch } from "@/evals/pal/offlineFetch";
import { POST } from "@/app/api/ask/route";
import { GET as getVenue } from "@/app/api/venue/[id]/route";
import { runAsk } from "@/lib/ask/runAsk";
import { runAskTool } from "@/lib/ask/tools";

beforeEach(() => {
  vi.stubGlobal("fetch", offlineFetch);
  isLimitedMock.mockReset().mockResolvedValue(false);
  modelLoopMock.mockReset().mockResolvedValue(null);
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function post(body: unknown, ip: string): Promise<Response> {
  return POST(
    new Request("http://localhost/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("POST /api/ask", () => {
  it("does not spend the model budget on a deterministic hours question", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "fake");
    const response = await post({ query: "What are the opening hours at The Harp?" }, "203.0.113.10");
    expect(response.status).toBe(200);
    expect((isLimitedMock.mock.calls as unknown[][]).some(([key]) => String(key).startsWith("paid-spend:ask"))).toBe(false);
    expect(modelLoopMock).not.toHaveBeenCalled();
  });

  it("carries each Soho pint publisher and read date into its answer card", async () => {
    const response = await post({ query: "Find me four pubs in Soho", cityId: "london" }, "203.0.113.183");
    const body = await response.json();
    expect(response.status).toBe(200);
    const card = body.cards.find((item: { venueId: string }) => item.venueId === "venue-e1srzr");
    expect(card).toMatchObject({ price: 6.25, provenance: { kind: "directory", label: `Pint Prices.` } });
  });

  it("asks for a listed pub instead of arbitrary cards for an unanchored pint comparison", async () => {
    const query = "Cheapest pint";
    const body = await (await post({ query, cityId: "london" }, "203.0.113.82")).json();
    expect(body.toolsUsed).toEqual(["venue_prices"]);
    expect(body.answer).toBe("Name a pub to check a price.");
    expect(body.cards).toEqual([]);
    const result = await runAskTool("search_venues", { query }, { query, cityId: "london", skipModel: true });
    expect(result.cards).toEqual([]);
  });

  it("scopes missing Sherlock Holmes wine prices to people logs while preserving its published menu", async () => {
    const body = await (await post({ query: "Wine prices at Sherlock Holmes", cityId: "london" }, "203.0.113.82")).json();
    expect(body.toolsUsed).toEqual(["venue_drinks"]);
    expect(body.cards).toHaveLength(8);
    expect(body.cards[0]).toMatchObject({ venueId: "venue-gk2fp9", price: 7.2, menuEvidence: { itemName: "Organic Pinot Grigio, Riff, Italy", serving: null, caloriesKcal: null, observedAt: "2026-09-21T18:41:07.759Z" } });
    expect(body.cards.every((card: { menuEvidence: { category: string } }) => card.menuEvidence.category === "wine")).toBe(true);
    expect(body.proposals).toMatchObject([{ kind: "open_venue", venueId: expect.any(String) }]);
    const id = body.proposals[0].venueId;
    const detail = await (await getVenue(new Request(`http://localhost/api/venue/${id}`), {
      params: Promise.resolve({ id }),
    })).json();
    expect(detail.venue.priceUpdates.drink).toContainEqual(expect.objectContaining({
      drinkName: "Organic Pinot Grigio, Riff, Italy",
      category: "wine",
      priceGbp: 7.2,
      observedAt: "2026-09-21T18:41:07.759Z",
      source: expect.objectContaining({ url: "https://www.greeneking.co.uk/pubs/greater-london/sherlock-holmes/menu" }),
    }));
    expect(body.answer).not.toMatch(/people-logged|Source read|Price observed/);
    expect(body.answer).not.toContain("No wine prices recorded");
    expect(body.answer).toContain("Organic Pinot Grigio, Riff, Italy at Sherlock Holmes: £7.20.");
    expect(body.sources).toContainEqual(expect.objectContaining({ kind: "published-menu", url: "https://www.greeneking.co.uk/pubs/greater-london/sherlock-holmes/menu" }));
  });

  it.each(NAMED_QUALIFIED_PRICE_REQUESTS)("keeps named prices across time qualifiers: $query", async ({ query, tool, category }) => {
    const body = await (await post({ query, cityId: "london" }, "203.0.113.82")).json();
    expect(body.toolsUsed).toEqual([tool]);
    expect(body.answer).toContain("Fox and Anchor");
    expect(body.answer).not.toMatch(/don't have a price for|can't compare|only compare pint prices/i);
    const result = await runAskTool("venue_prices", { venueName: "The Lamb", query: "pints" }, { query, cityId: "london", skipModel: true });
    expect(result).toMatchObject({ tool, data: { venueId: "venue-phg4ss" } });
    if (category) expect(result.priceEvidence?.filter((price) => price.category !== category)).toEqual([]);
  });

  it.each([
    ["Fox and Anchor", "venue-phg4ss", "Fox and Anchor"],
    ["Fox and Firkin", "venue-xoqiq5", "Fox and Firkin"],
    ["Fox & Anchor", "venue-phg4ss", "Fox and Anchor"],
    ["Fox and Anchor near the Tube", "venue-phg4ss", "Fox and Anchor"],
    ["The Black Friar, Blackfriars", "venue-eltcmh", "The Blackfriar"],
  ])("keeps compound names and aliases in named category prices: %s", async (name, venueId, canonical) => {
    const query = `Wine prices at ${name}`;
    const response = await post({ query, cityId: "london" }, "203.0.113.82");
    const body = await response.json();
    expect(body.toolsUsed).toEqual(["venue_drinks"]);
    expect(body.answer).toContain(canonical);
    expect(body.cards.every((card: { note: string }) => !/listed pint/i.test(card.note))).toBe(true);
    const result = await runAskTool("venue_prices", { query: "pints", venueName: "The Lamb" }, { cityId: "london", query, skipModel: true });
    expect(result.data).toMatchObject({ venueId });
    expect(result.priceEvidence?.every((price) => price.category === "wine")).toBe(true);
  });

  it.each(VIBE_CHIPS)("retains the actual $label constraints at tool execution", async (chip) => {
    const tool = { bender: "propose_plan", lit: "whats_on", quiet: "search_venues", cheeky: "search_venues", match: "whats_on", quiz: "whats_on", date: "search_venues" }[chip.id];
    const result = await runAskTool(tool, { query: chip.ask }, { query: chip.ask, cityId: "london", skipModel: true });
    expect(result.ok).toBe(true);
    if (["lit", "match", "quiz"].includes(chip.id)) {
      const kind = { lit: "music", match: "sport", quiz: "quiz" }[chip.id as "lit" | "match" | "quiz"];
      expect(result.data).toMatchObject({ kind, window: "tonight" });
      expect(result.answerHint).toMatch(/(?:couldn't find|listed|on ).*tonight/i);
      expect(result.cards.every((card) => card.provenance?.kind === "whats-on")).toBe(true);
    } else {
      expect(result.data).toMatchObject({ intent: { mood: expect.arrayContaining([...chip.moods]) } });
      expect(result.cards.length).toBeGreaterThan(0);
      expect(result.priceEvidence).toHaveLength(result.cards.length);
      if (chip.id === "cheeky" || chip.id === "bender") {
        expect(result.data).toMatchObject({ intent: { maxPintPrice: 6 } });
        expect(result.cards.every((card) => typeof card.price === "number" && card.price <= 6)).toBe(true);
      }
      if (chip.id === "bender") expect(result.data).toMatchObject({ intent: { groupSize: 4 } });
      if (chip.id === "date") {
        const venues = (result.data as { venues: Array<{ reasons: string[] }> }).venues;
        expect(venues.every((venue) => venue.reasons.includes("Good date-night fit") && venue.reasons.includes("Venue heritage on record") && venue.reasons.includes("Quietness not checked"))).toBe(true);
      }

    }
  });

  it.each(QUALIFIED_PRICE_REQUEST_SAMPLE)("fences the complete price request at HTTP and tool boundaries: $query", async ({ query, code, wording }) => {
    const response = await post({ query, cityId: "london" }, "203.0.113.82");
    const body = await response.json();
    expect(body.answer).toMatch(wording);
    expect(body.cards).toEqual([]);
    expect(body.toolsUsed).toEqual([]);
    const keyless = await runAsk({ query, cityId: "london", skipModel: true });
    expect(keyless.answer).toMatch(wording);
    expect(keyless.cards).toEqual([]);
    for (const name of ["search_venues", "venue_prices", "venue_drinks", "cheapest_pint_near"] as const) {
      const result = await runAskTool(name, { query: "pints", venueName: "The Lamb" }, { cityId: "london", query, skipModel: true });
      expect(result).toMatchObject({ ok: false, data: { code }, cards: [], proposals: [], priceEvidence: [] });
    }
  });

  it.each([
    ["propose_plan", "Plan a big night for four of us, with cheap pints and a lively route", { mood: ["lively"], groupSize: 4, maxPintPrice: 6 }],
    ["search_venues", "Find cheap quiet pubs in Soho", { mood: ["quiet"], groupSize: 2, maxPintPrice: 6, area: "Soho" }],
    ["search_venues", "somewhere cheap and quiet", { mood: ["quiet"], groupSize: 2, maxPintPrice: 6 }],
    ["search_venues", "Somewhere cheap in Soho", { mood: [], groupSize: 2, maxPintPrice: 6, area: "Soho" }],
    ["search_venues", "Find four pubs in Soho under £6 a pint.", { mood: [], groupSize: 2, maxPintPrice: 6, area: "Soho" }],
  ] as const)("keeps the original constraints and price evidence at the %s tool boundary", async (tool, query, intent) => {
    const result = await runAskTool(tool, { query: "pubs" }, { cityId: "london", query, skipModel: true });
    expect(result.ok).toBe(true);
    expect(result.tool).toBe(tool);
    expect(result.data).toMatchObject({ intent });
    expect(result.cards.length).toBeGreaterThan(0);
    expect(result.priceEvidence).toHaveLength(result.cards.length);
    for (const card of result.cards) {
      expect(card.price).toBeLessThanOrEqual(6);
      expect(result.priceEvidence).toContainEqual({
        cardKey: card.key, venueId: card.venueId, priceGbp: card.price,
        kind: "listed-pint", category: "beer", source: "directory", reportedAt: null, serving: "pint",
      });
    }
  });

  it.each([
    "How much is wine at The Eagle?",
    "Wine price at The Eagle",
    "What does wine cost at The Eagle?",
    "Wine prices at The Eagle",
    "Prices for wine at The Eagle",
    "Wine costs at The Eagle",
  ])("reads category prices for %s without selecting the pint-price tool", async (query) => {
    const result = await runAsk({ query, cityId: "london", skipModel: true });
    expect(result.toolsUsed).toEqual(["venue_drinks"]);
    expect(result.toolsUsed).not.toContain("venue_prices");
    expect(result.toolsUsed).not.toContain("cheapest_pint_near");
    for (const card of result.cards) {
      expect(card.note).not.toMatch(/recorded pint|listed pint/i);
    }
    expect(modelLoopMock).not.toHaveBeenCalled();
  });

  it("refuses an area burger price before model routing or price cards", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const result = await runAsk({ query: "How much is a burger in Camden?", cityId: "london" });
    expect(result.answer).toMatch(/meal prices|food prices|menu prices/i);
    expect(result.cards).toEqual([]);
    expect(result.proposals).toEqual([]);
    expect(result.toolsUsed).toEqual([]);
    expect(modelLoopMock).not.toHaveBeenCalled();
  });

  it.each([
    "Price of Coke at The Eagle",
    "How much for Coke at The Eagle?",
    "Coke price at The Eagle",
    "Coke prices at The Eagle",
    "Prices for Coke at The Eagle",
  ])("requests a pub identity for ambiguous named Coke pricing: %s", async (query) => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const result = await runAsk({ query, cityId: "london" });
    expect(result.answer).toMatch(/Name a pub/i);
    expect(result.cards).toEqual([]);
    expect(result.proposals).toEqual([]);
    expect(result.toolsUsed).toEqual(["venue_drinks"]);
    expect(modelLoopMock).not.toHaveBeenCalled();
  });

  it("returns the public error envelope when rate limiting fails", async () => {
    isLimitedMock.mockRejectedValueOnce(new Error("limiter unavailable"));

    const response = await post({ query: "Quiet near Bank" }, "198.51.100.19");

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: "Couldn't answer that right now.",
      code: "ASK_UNAVAILABLE",
      retryable: true,
    });
  });

  it("ignores model answer prose and composes from tool results", async () => {
    const card = {
      key: "venue-1",
      venueId: "venue-1",
      title: "The Lamb",
      place: "Bloomsbury",
      note: "Quiet",
      price: 5.4,
      provenance: { label: "On record", kind: "directory" },
    };
    modelLoopMock.mockResolvedValueOnce({
      toolResults: [{
        ok: true,
        tool: "search_venues",
        data: null,
        provenance: [],
        cards: [card],
        proposals: [],
        answerHint: "The Lamb is listed.",
      }],
      answer: "2 grounded picks from CityMCP",
    });
    process.env.ANTHROPIC_API_KEY = "test-key";

    const result = await runAsk({ query: "Somewhere quiet in Bloomsbury", cityId: "london" });

    expect(result.answer).toBe("1 pick from the listed pubs. The Lamb is listed.");
    expect(result.answer).not.toMatch(/CityMCP|grounded/iu);
  });
});

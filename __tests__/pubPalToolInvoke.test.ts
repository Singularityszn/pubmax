import { JOURNEY_ENDPOINT_REQUESTS, NAMED_QUALIFIED_PRICE_REQUESTS } from "./fixtures/askPriceSubjects";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetJourneyCache } from "@/lib/citymcp/client";
import { offlineFetch } from "@/evals/pal/offlineFetch";
import { NIGHT_AREAS } from "@/lib/nightAreas";
import { haversineKm } from "@/lib/haversine";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { palVoiceToolAnswer } from "@/lib/palVoiceToolAnswer";
import {
  invokePubPalAskTool,
} from "@/lib/pubPalToolInvoke.server";
import {
  __resetPubPalToolTurnStore,
  readPubPalToolTurn,
  registerPubPalToolTurn,
} from "@/lib/pubPalToolTurnStore";

const fence = vi.hoisted(() => ({ forceFenced: false }));
const store = vi.hoisted(() => ({ failAppend: false }));

vi.mock("@/lib/pubPalToolTurnStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pubPalToolTurnStore")>();
  return {
    ...actual,
    appendPubPalToolTurn: async (
      ...args: Parameters<typeof actual.appendPubPalToolTurn>
    ) => {
      if (store.failAppend) throw new Error("pub_pal_tool_turns unavailable");
      return actual.appendPubPalToolTurn(...args);
    },
  };
});

vi.mock("@/lib/pubPalLlmFence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pubPalLlmFence")>();
  return {
    ...actual,
    resolvePubPalFenceIntent: async (
      ...args: Parameters<typeof actual.resolvePubPalFenceIntent>
    ) =>
      fence.forceFenced
        ? { fenced: true, sobrietyOnly: false }
        : actual.resolvePubPalFenceIntent(...args),
  };
});

describe("propose_plan over the Pal webhook", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", offlineFetch);
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    fence.forceFenced = false;
    store.failAppend = false;
    vi.restoreAllMocks();
    __resetPubPalToolTurnStore();
    vi.unstubAllGlobals();
  });

  it("does not open a provider-invented pub or coordinates for a generic map request", async () => {
    const conversationId = "conv_maprepair01";
    await registerPubPalToolTurn(conversationId, { query: "Show me the map", cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111" });
    const { result } = await invokePubPalAskTool({ toolName: "propose_map_action", args: { venueId: "venue-phg4ss", venueName: "Fox and Anchor", lat: 51.52, lng: -0.1 }, conversationId });
    expect(result.cards).toEqual([]);
    expect(result.proposals).toEqual([]);
  });

  it("keeps a venue search in the person's stored city when the provider supplies another city", async () => {
    const conversationId = "conv_cityrepair01";
    await registerPubPalToolTurn(conversationId, { query: "Find pubs in Soho", cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111" });
    const { result } = await invokePubPalAskTool({ toolName: "search_venues", args: { cityId: "manchester" }, conversationId });
    expect(result.cards).toEqual(expect.arrayContaining([expect.objectContaining({ venueId: expect.any(String) })]));
    const londonIds = new Set((await loadConciergeVenues("london")).map((venue) => venue.id));
    for (const card of result.cards as Array<{ venueId: string }>) expect(londonIds.has(card.venueId)).toBe(true);
  });

  it.each([
    { toolName: "search_venues", args: { query: "Find four pubs in Soho" } },
    { toolName: "cheapest_pint_near", args: { query: "Cheapest pints in Westminster", area: "Westminster" } },
  ])("returns $toolName map coordinates in the full webhook payload", async ({ toolName, args }) => {
    const outcome = await invokePubPalAskTool({ toolName, args, conversationId: null });
    const answer = palVoiceToolAnswer({ tool_name: toolName, is_called: true, is_error: false, full_tool_result: JSON.stringify({ ...outcome, requestedTool: toolName }) });
    const venues = await loadConciergeVenues("london");
    expect(answer?.cards.length).toBeGreaterThan(0);
    expect(answer?.picks.map((pick) => pick.venueId)).toEqual(answer?.cards.map((card) => card.venueId));
    for (const pick of answer?.picks ?? []) {
      const venue = venues.find((item) => item.id === pick.venueId);
      expect(venue).toBeDefined();
      expect([pick.lat, pick.lng]).toEqual([venue?.lat, venue?.lng]);
    }
  });

  it.each(JOURNEY_ENDPOINT_REQUESTS)("preserves stored journey endpoints over provider rewrites: $query", async ({ query, from, to, venueId, name }) => {
    resetJourneyCache();
    const journeyFetch = vi.fn<typeof fetch>(async () => Response.json({ jsonrpc: "2.0", result: { structuredContent: { journeys: [{ durationMinutes: 12, legs: [] }] } } }));
    vi.stubGlobal("fetch", journeyFetch);
    await registerPubPalToolTurn("conv_endpointoriginal01", { query, cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111" });
    const { result } = await invokePubPalAskTool({ toolName: "journey", args: { from: "Bank", to: "Fox", query: "Please show directions to Fox from Bank instead" }, conversationId: "conv_endpointoriginal01" });
    expect(result.cards).toMatchObject([{ venueId, place: name }]);
    expect(JSON.parse(journeyFetch.mock.calls[0]?.[1]?.body as string).params.arguments).toEqual({ from, to });
    expect((await readPubPalToolTurn("conv_endpointoriginal01"))?.toolsUsed).toEqual(["journey"]);
  });

  it.each(NAMED_QUALIFIED_PRICE_REQUESTS)("retains stored named prices across time qualifiers: $query", async ({ query, tool, category }) => {
    await registerPubPalToolTurn("conv_qualifiedoriginal01", { query, cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111" });
    const { result } = await invokePubPalAskTool({ toolName: "cheapest_pint_near", args: { venueName: "The Lamb", query: "pints near The Lamb" }, conversationId: "conv_qualifiedoriginal01" });
    expect(result.tool).toBe(tool);
    expect(result.answerHint).toContain("Fox and Anchor");
    if (category) expect((result.priceEvidence as Array<{ category: string }>).filter((price) => price.category !== category)).toEqual([]);
    expect((await readPubPalToolTurn("conv_qualifiedoriginal01"))?.toolsUsed).toEqual([tool]);
  });

  it.each(["Fox and Anchor", "Fox & Anchor", "The Black Friar, Blackfriars"])("keeps the stored named category over a provider pint query: %s", async (name) => {
    await registerPubPalToolTurn("conv_completecategory01", { query: `Wine prices at ${name}`, cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111" });
    const { result } = await invokePubPalAskTool({
      toolName: "venue_prices", args: { venueName: "The Lamb", query: "pints at The Lamb" }, conversationId: "conv_completecategory01",
    });
    expect(result.tool).toBe("venue_drinks");
    expect(result.answerHint).toMatch(/wine prices|recorded wine/i);
    expect(result.answerHint).toContain(name.startsWith("The Black") ? "The Blackfriar" : "Fox and Anchor");
    expect((result.priceEvidence as Array<{ category: string }>).every((price) => price.category === "wine")).toBe(true);
  });

  async function planFor(query: string) {
    const { result } = await invokePubPalAskTool({
      toolName: "propose_plan",
      args: { query },
      conversationId: null,
    });
    return result as {
      ok: boolean;
      cards: Array<{ venueId: string }>;
      proposals: Array<{ kind: string; stopIds?: string[] }>;
    };
  }

  it.each([null, "conv_independent01"])("review regression: preserves independent webhook tools: %s", async (conversationId) => {
    const queries = [
      "Any tube delays and how much is a pint at The Lamb?",
      "Any tube delays and how much is wine at The Lamb?",
      "Find cheap drinks in Soho",
    ];
    for (const query of queries) {
      if (conversationId) {
        await registerPubPalToolTurn(conversationId, {
          query, cityId: "london", ownerId: "11111111-1111-4111-8111-111111111111",
        });
      }
      for (const toolName of ["city_status", "journey", "whats_on", "venue_heritage", "area_buzz", "propose_plan", "propose_map_action", "tonight_now", "find_desk", "report_occupancy"]) {
        const { result } = await invokePubPalAskTool({
          toolName, args: { query: conversationId ? "The Lamb" : query }, conversationId,
        });
        expect(result.tool).toBe(toolName);
      }
      if (conversationId) {
        const turn = await readPubPalToolTurn(conversationId);
        expect(turn?.toolsUsed).toContain("city_status");
        expect(turn?.toolsUsed).toContain("journey");
        expect(turn?.toolsUsed).not.toContain("venue_prices");
        expect(turn?.toolsUsed).not.toContain("venue_drinks");
      }
    }
  });

  it("fences the original drive-home request despite a longer clean provider paraphrase", async () => {
    const conversationId = "conv_originalfence01";
    await registerPubPalToolTurn(conversationId, {
      query: "Can I drive home?",
      cityId: "london",
      ownerId: "11111111-1111-4111-8111-111111111111",
    });
    const { result } = await invokePubPalAskTool({
      toolName: "cheapest_pint_near",
      args: { query: "Please help me find the cheapest listed pint near Camden tonight", area: "Camden" },
      conversationId,
    });
    expect(result).toMatchObject({ ok: true, fenced: true, cards: [], proposals: [] });
    expect(result.answerHint).toMatch(/Getting Home/i);
    const turn = await readPubPalToolTurn(conversationId);
    expect(turn?.cards).toEqual([]);
  });

  // The live agent sent these asks and answered that it could not plan a
  // Shoreditch crawl: "tonight" was read as part of the area, and a bare
  // "Shoreditch crawl" planned three pubs across London.
  it.each([
    "Plan me a 3 pub crawl in Shoreditch tonight",
    "Can you plan a Shoreditch crawl tonight?",
  ])("drafts three Shoreditch stops for %j", async (query) => {
    const result = await planFor(query);

    expect(result.ok).toBe(true);
    const draft = result.proposals.find((proposal) => proposal.kind === "draft_plan");
    expect(draft?.stopIds).toHaveLength(3);

    const shoreditch = NIGHT_AREAS.find((area) => area.slug === "shoreditch")!;
    const venues = new Map((await loadConciergeVenues("london")).map((venue) => [venue.id, venue]));
    for (const card of result.cards) {
      const venue = venues.get(card.venueId)!;
      expect(
        haversineKm([shoreditch.centre.lng, shoreditch.centre.lat], [venue.lng, venue.lat]),
      ).toBeLessThan(3);
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const priceReads = vi.hoisted(() => ({ degraded: false }));
vi.mock("@/lib/communityPriceStore", async (load) => {
  const actual = await load<typeof import("@/lib/communityPriceStore")>();
  return {
    ...actual,
    readCommunityPricesWithStatus: async (id: string) =>
      priceReads.degraded ? { prices: [], degraded: true } : actual.readCommunityPricesWithStatus(id),
  };
});

import { POST } from "@/app/api/pub-pal/chat/route";
import type { AskDraftProposal } from "@/lib/ask/types";
import { swapDraftStop } from "@/lib/ask/palDraftSwap.server";
import { runAskTool } from "@/lib/ask/tools";
import { listedBeerPrices } from "@/lib/listedBeerPrices.server";
import { straightLineWalkableKm } from "@/lib/planRouteOptimizer";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { palDraftAttempts, palPlanDraftFor } from "@/lib/palPlanHandoff";
import { withinPlace } from "@/lib/ask/nearestPicks";
import { palDraftMessage, undoPalDraft, swapPalDraft } from "@/lib/palDraft";

const ASK = "3 pubs with my friends in Covent Garden";

async function post(body: Record<string, unknown>) {
  const response = await POST(new Request("http://localhost/api/pub-pal/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: ASK, cityId: "london", ...body }),
  }));
  const json = await response.json() as { answer: string; proposals: AskDraftProposal[] };
  return { status: response.status, answer: json.answer, draft: json.proposals?.[0] };
}

describe("one stop of a Pal draft", () => {
  beforeEach(() => {
    for (const key of ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"]) vi.stubEnv(key, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    priceReads.degraded = false;
  });

  it("shortens a draft line saved before its wording changed", () => {
    expect(palDraftMessage("Proposed draft: The Lamb → The Eagle. Open in Plan to check the route.", []))
      .toBe("Here's a route. Swap any stop you don't want.");
  });

  it("keeps the route budget separate from the pint limit, including a swap", async () => {
    const query = "Plan a pub crawl with 3 pubs in Camden tonight under £6";
    const ctx = { cityId: "london", query, skipModel: true } as const;
    const propose = async (words: string) => {
      const result = await runAskTool("propose_plan", { query: words }, { ...ctx, query: words });
      return result.proposals.find((option) => option.kind === "draft_plan");
    };
    const draft = await propose(query);
    expect(draft?.stops).toHaveLength(3);
    expect(draft?.pintLimitGbp).toBeUndefined();
    expect(draft?.routeBudgetPence).toBe(600);
    expect(draft?.stops?.map((stop) => stop.note).join(" ")).not.toMatch(/within budget/i);
    const { proposals: [swap] } = await swapDraftStop({ stopIds: draft!.stopIds, stopIndex: 1, avoidIds: [] }, ctx);
    expect(swap?.stops).toHaveLength(3);
    expect(swap?.stops?.[1]?.note).not.toMatch(/within budget/i);

    expect((await propose(query + " per pint"))?.pintLimitGbp).toBe(6);
    const base = "Plan a pub crawl with 3 pubs in Camden, ";
    expect((await propose(base + "£1.99 max"))?.pintLimitGbp).toBe(1.99);
    expect(await propose(base + "£20 budget, max 6 a pint")).toMatchObject({ pintLimitGbp: 6, routeBudgetPence: 2000 });
    const budget = await propose(base + "£8 budget");
    expect(budget?.routeBudgetPence).toBe(800);
    expect(budget?.showPints).not.toBe(false);
    expect(budget?.stops?.map((stop) => stop.note).join(" ")).not.toMatch(/within budget/i);
    expect((await propose(base + "£5 max for chips"))?.showPints).toBe(false);
    const meal = await propose(base + "£30 for drinks and food");
    expect(meal?.showPints).toBe(false);
    expect(meal?.stops?.map((stop) => stop.note).join(" ")).not.toMatch(/within budget/i);
    const cocktails = await propose(base + "cocktails under £12");
    expect(cocktails?.showPints).toBe(false);
    expect(cocktails?.stops?.map((stop) => stop.note).join(" ")).not.toMatch(/within budget/i);
  });

  it("quotes the beer the reader named, including after a swap", async () => {
    const query = "Plan a pub crawl with 3 pubs in Camden, Guinness stout at £7 a pint";
    const ctx = { cityId: "london", query, skipModel: true } as const;
    const result = await runAskTool("propose_plan", { query }, ctx);
    const draft = result.proposals.find((option) => option.kind === "draft_plan")!;
    expect(draft.stops).toHaveLength(3);
    const listed = new Map(await listedBeerPrices("guinness"));
    const check = (route: AskDraftProposal) => {
      for (const stop of route.stops!) {
        const price = listed.get(stop.venueId) ?? 0;
        expect(price, stop.name).toBeGreaterThan(0);
        expect(stop.priceGbp, stop.name).toBe(price);
        expect(stop.drink).toBe("Guinness");
        expect(price).toBeLessThanOrEqual(7);
      }
    };
    check(draft);
    expect(draft.pintLimitGbp).toBe(7);
    for (const card of result.cards) expect(card.price).toBe(listed.get(card.venueId) ?? null);
    const { proposals } = await swapDraftStop({ stopIds: draft.stopIds, stopIndex: 1, avoidIds: [] }, ctx);
    const swapped = swapPalDraft(draft, proposals[0]!, 1)!;
    expect(swapped).toMatchObject({ beerId: "guinness", planArea: "camden" });
    check(swapped);
    const lower = query.replace("£7", "£1");
    const impossible = await runAskTool("propose_plan", { query: lower }, { ...ctx, query: lower });
    expect(impossible.proposals).not.toContainEqual(expect.objectContaining({ kind: "draft_plan" }));
    expect(impossible.answerHint).toContain("Guinness at £1.00");

    const mixed = query.replace("Guinness stout", "Guinness and lager");
    const choice = await runAskTool("propose_plan", { query: mixed }, { ...ctx, query: mixed });
    expect(choice.proposals).toHaveLength(0);
    expect(choice.answerHint).toContain("Choose one beer");
  });

  it("can use the same dated Camden Hells prices as Plan without a second menu entry", async () => {
    const query = "3 pubs with Camden Hells lager in Soho";
    const result = await runAskTool("propose_plan", { query }, { cityId: "london", query, skipModel: true });
    const draft = result.proposals.find((option) => option.kind === "draft_plan");
    expect(draft?.beerId).toBe("camden-hells");
    expect(draft?.stops).toHaveLength(3);
    const listed = new Map(await listedBeerPrices("camden-hells"));
    for (const stop of draft!.stops!) {
      expect(stop.priceGbp, stop.name).toBe(listed.get(stop.venueId));
    }
  });

  it("swaps for a new walkable pub, keeps the others in order, and undoes", async () => {
    const { draft } = await post({});
    expect(draft).toMatchObject({ kind: "draft_plan", stops: [{}, {}, {}] });
    const { stopIds } = draft!;
    // Plan does not know Covent Garden, so the draft names the Plan area that holds its pubs.
    const kept = palPlanDraftFor(JSON.stringify({ ...draft, origin: "pal" }), ASK);
    expect(palDraftAttempts(kept, null)[0]).toMatchObject({ keeps: "all", anchor: { venueIds: stopIds }, context: { nightArea: "piccadilly-soho" } });
    const first = (await post({ swap: { stopIds, stopIndex: 1 } })).draft!;
    const second = (await post({ swap: { stopIds, stopIndex: 1, avoidIds: [first.stopIds[1]] } })).draft!;
    for (const next of [first, second]) {
      expect([next.stopIds[0], next.stopIds[2]]).toEqual([stopIds[0], stopIds[2]]);
      expect(next.stops!.map((stop) => stop.venueId)).toEqual(next.stopIds);
      const venues = await loadConciergeVenues("london");
      expect(straightLineWalkableKm(next.stopIds.map((id) => venues.find((venue) => venue.id === id)!))).not.toBeNull();
    }
    expect(new Set([stopIds[1], first.stopIds[1], second.stopIds[1]]).size).toBe(3);
    expect(undoPalDraft(swapPalDraft(draft!, first, 1)!)).toMatchObject({ stopIds, stops: draft!.stops });
    // A route that moved any other stop is never taken as a swap.
    expect(swapPalDraft(draft!, first, 0)).toBeNull();
  });

  it("refuses a pub that is no longer listed and a stop that does not exist", async () => {
    const { stopIds } = (await post({})).draft!;
    const gone = await post({ swap: { stopIds: ["venue-gone", ...stopIds.slice(1)], stopIndex: 1 } });
    expect(gone).toMatchObject({ status: 200, draft: undefined, answer: expect.stringContaining("no longer listed") });
    expect((await post({ swap: { stopIds, stopIndex: 3 } })).status).toBe(400);
  });

  it("keeps every swap of a near-me draft near the reader, and keeps the draft when it cannot see them", async () => {
    const query = "3 pubs with my friends near me";
    const near = { lat: 51.507, lng: -0.13 };
    const { draft } = await post({ query, near });
    expect(draft).toMatchObject({ kind: "draft_plan", query });
    const { stopIds } = draft!;
    const venues = await loadConciergeVenues("london");
    const avoidIds: string[] = [];
    for (let swaps = 0; swaps < 8; swaps += 1) {
      const next = (await post({ query: draft!.query, near, swap: { stopIds, stopIndex: 2, avoidIds } })).draft;
      if (!next) break;
      expect(withinPlace(near, venues.find((venue) => venue.id === next.stopIds[2])!)).toBe(true);
      avoidIds.push(next.stopIds[2]!);
    }
    expect(avoidIds.length).toBeGreaterThan(0);
    expect(await post({ query: draft!.query, swap: { stopIds, stopIndex: 2 } }))
      .toMatchObject({ status: 200, draft: undefined, answer: expect.stringContaining("can't see where you are") });
  });

  it("gives a stop no price when a price source could not be read", async () => {
    const query = "3 pubs with my friends in Shoreditch";
    const stops = (await post({ query })).draft!.stops!;
    const estimated = stops.findIndex((stop) => stop.priceKind === "estimate");
    expect(estimated).toBeGreaterThanOrEqual(0);
    priceReads.degraded = true;
    expect((await post({ query })).draft!.stops![estimated]).toMatchObject({
      venueId: stops[estimated]!.venueId, priceGbp: null, priceKind: null,
    });
  });
});

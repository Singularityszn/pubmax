// F3 concierge-as-map-home client logic (lib/conciergeAskClient.ts): latest-ask
// wins ordering, honest timeout, curated error copy (no raw JS error text ever
// reaches the UI), and both response-shape normalisations.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ASK_FALLBACK_MESSAGE,
  answerFromBody,
  createAskSession,
} from "@/lib/conciergeAskClient";
import { defined } from "@/__tests__/helpers/defined";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const VENUE_BODY = {
  intent: { mood: ["cosy"], groupSize: 4 },
  intentSource: "deterministic",
  venues: [
    {
      id: "venue-1",
      name: "The Lamb",
      area: "Bloomsbury",
      lat: 51.5,
      lng: -0.12,
      cheapestPrice: 5.4,
      score: 0.9,
      reasons: ["Quiet back room"],
    },
  ],
};

describe("createAskSession", () => {
  it("returns the normalised answer on a happy-path response", async () => {
    const ask = createAskSession({
      fetchImpl: async () => jsonResponse(VENUE_BODY),
    });
    const result = await ask("quiet near bank", "london");
    expect(result).not.toBeNull();
    expect(result?.status).toBe("answered");
    if (result?.status === "answered") {
      expect(result.cards).toHaveLength(1);
      expect(defined(result.cards[0]).venueId).toBe("venue-1");
      expect(result.message).toBe("1 pick from our records, each with its source.");
    }
  });

  it("drops the stale response when a newer ask supersedes it (latest wins)", async () => {
    let resolveSlow: (r: Response) => void = () => {};
    const slow = new Promise<Response>((resolve) => {
      resolveSlow = resolve;
    });
    let call = 0;
    const ask = createAskSession({
      fetchImpl: () => {
        call += 1;
        return call === 1 ? slow : Promise.resolve(jsonResponse(VENUE_BODY));
      },
    });

    const first = ask("first", "london");
    const second = await ask("second", "london");
    expect(second?.status).toBe("answered");

    // The first (stale) request now resolves — it must yield null, never a
    // result that could overwrite the newer answer.
    resolveSlow(jsonResponse({ venues: [], message: "stale" }));
    expect(await first).toBeNull();
  });

  it("times out a hung request and ends with curated error copy", async () => {
    const ask = createAskSession({
      timeoutMs: 20,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    });
    const result = await ask("anything", "london");
    expect(result).toEqual({ status: "error", message: ASK_FALLBACK_MESSAGE });
  });
});

describe("the reader's position", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function sent(asks: string[], locate: (ok: PositionCallback, no?: PositionErrorCallback | null) => void) {
    const getCurrentPosition = vi.fn(locate);
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
    const bodies: Array<Record<string, unknown>> = [];
    const ask = createAskSession({ fetchImpl: async (_input, init) => {
      bodies.push(JSON.parse(init?.body as string));
      return jsonResponse(VENUE_BODY);
    } });
    for (const query of asks) await ask(query, "london");
    return { bodies, getCurrentPosition };
  }
  const found = (ok: PositionCallback) => ok({ coords: { latitude: 51.461789, longitude: -0.138412 }, timestamp: 1 } as GeolocationPosition);

  it("travels coarsened, with a near-me ask and its follow-up only", async () => {
    const { bodies } = await sent(["quiet pub in Soho", "pubs near me", "with food"], found);
    expect(bodies.map((body) => body.near)).toEqual([undefined, { lat: 51.462, lng: -0.138 }, { lat: 51.462, lng: -0.138 }]);
  });

  it("is not asked for when the ask names a place", async () => {
    const { getCurrentPosition } = await sent(["pubs in Soho", "closest pub to Bank", "nearby pubs in Camden"], found);
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});

describe("answerFromBody", () => {
  it("normalises a venue-ranking answer into map-linkable cards", () => {
    const result = answerFromBody(VENUE_BODY);
    expect(result.status).toBe("answered");
    if (result.status === "answered") {
      expect(result.cards[0]).toEqual({
        key: "venue-1",
        venueId: "venue-1",
        title: "The Lamb",
        place: "Bloomsbury",
        note: "Quiet back room",
        price: 5.4,
      });
    }
  });

  it("keeps the route's degraded-path message and yields no cards", () => {
    const result = answerFromBody({
      venues: [],
      message: "I couldn't load grounded venue options just now, so I won't make any up.",
    });
    expect(result.status).toBe("answered");
    if (result.status === "answered") {
      expect(result.cards).toHaveLength(0);
      expect(result.message).toContain("won't make any up");
    }
  });
});

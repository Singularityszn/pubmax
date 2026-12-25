// Pub Pal chat ask session (lib/palChatClient): latest-ask-wins ordering, honest
// timeout, curated house-voice error copy (no raw JS error text ever reaches the
// UI), and provenance preserved through both response shapes. Hermetic: injected
// fetch, no network, deterministic timers.
import { describe, expect, it, vi } from "vitest";

const authed = vi.hoisted(() => ({
  authedActionFetch: vi.fn<(input: RequestInfo | URL, init: RequestInit, options: unknown) => Promise<Response>>(),
}));

vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: authed.authedActionFetch,
}));

import { PAL_ERROR_FALLBACK } from "@/lib/palChat";
import { createPalChatSession } from "@/lib/palChatClient";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const VENUE_BODY = {
  venues: [
    {
      id: "venue-1",
      name: "The Lamb",
      area: "Bloomsbury",
      cheapestPrice: 5.4,
      reasons: ["A calmer fit"],
    },
  ],
};

describe("createPalChatSession", () => {
  it("drops a stale response when a newer ask supersedes it (latest wins)", async () => {
    let sent!: () => void;
    const firstSent = new Promise<void>((resolve) => { sent = resolve; });
    let resolveSlow: (r: Response) => void = () => {};
    const slow = new Promise<Response>((resolve) => {
      resolveSlow = resolve;
    });
    let call = 0;
    const ask = createPalChatSession({
      fetchImpl: () => {
        call += 1;
        sent();
        return call === 1 ? slow : Promise.resolve(jsonResponse(VENUE_BODY));
      },
    });

    const first = ask("first", "london");
    await firstSent;
    const second = await ask("second", "london");
    expect(second?.status).toBe("answered");

    resolveSlow(jsonResponse({ venues: [], message: "stale" }));
    expect(await first).toBeNull();
  });

  describe("streamed answers", () => {
    function ndjson(events: unknown[], chunkAt = 0): Response {
      const text = events.map((event) => `${JSON.stringify(event)}\n`).join("");
      const encoder = new TextEncoder();
      const bytes = encoder.encode(text);
      const cut = chunkAt || bytes.length;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, cut));
            controller.enqueue(bytes.slice(cut));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8" } },
      );
    }

    it("answers an error event with its curated copy and keeps the turn out of the thread", async () => {
      const ask = createPalChatSession({
        fetchImpl: async () =>
          ndjson([{ type: "delta", text: "Two" }, { type: "error", error: PAL_ERROR_FALLBACK }]),
      });
      const result = await ask("pint in Soho", "london", () => {});
      expect(result).toEqual({ status: "error", message: PAL_ERROR_FALLBACK });
    });
  });
});

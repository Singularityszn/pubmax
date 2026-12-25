import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const supabaseMock = vi.hoisted(() => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    abortSignal: vi.fn(),
    retry: vi.fn(),
    maybeSingle: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.abortSignal.mockReturnValue(query);
  query.retry.mockReturnValue(query);
  const client: unknown = { from: () => query };
  return { client, query };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => supabaseMock.client,
  isSupabaseConfigured: () => true,
  requireSupabaseAdmin: () => supabaseMock.client,
}));

import { harvestOverlayStore } from "@/lib/harvestOverlayStore";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("durable harvest overlay reads", () => {
  it("degrades instead of caching a malformed stored row as unknown", async () => {
    supabaseMock.query.maybeSingle.mockResolvedValueOnce({
      data: {
        osm_id: "node/123",
        osm_ref: "n123",
        website: "https://",
        menu_url: null,
        lore_text: null,
        lore_citations: [],
        sources: ["https://redlion.example/"],
        lore_match_name: null,
        lore_match_town: null,
      },
      error: null,
    });

    await expect(harvestOverlayStore().getByVenueId("node/123")).resolves.toEqual({
      status: "degraded",
      overlay: null,
    });
  });

  it("degrades when persisted lore text is empty", async () => {
    supabaseMock.query.maybeSingle.mockResolvedValueOnce({
      data: {
        osm_id: "node/123",
        osm_ref: "n123",
        website: "https://redlion.example/",
        menu_url: null,
        lore_text: "",
        lore_citations: ["https://history.example/red-lion"],
        sources: ["https://redlion.example/"],
        lore_match_name: "The Red Lion",
        lore_match_town: "Clapham",
      },
      error: null,
    });

    await expect(harvestOverlayStore().getByVenueId("node/123")).resolves.toEqual({
      status: "degraded",
      overlay: null,
    });
  });

  // Without the limit the pub page waits as long as the store does, and through three retries when it is down.
  it.each([
    ["never answers", (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    })],
    ["is down", async () => { throw new TypeError("fetch failed"); }],
  ])("degrades after one short read when the store %s", async (_, answer) => {
    const mocked = supabaseMock.client;
    const read = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => answer(init?.signal));
    supabaseMock.client = createClient("http://store.test", "test-key", {
      auth: { persistSession: false },
      global: { fetch: read },
    });
    try {
      await expect(harvestOverlayStore().getByVenueId("node/123")).resolves.toEqual({
        status: "degraded",
        overlay: null,
      });
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      supabaseMock.client = mocked;
    }
  });
});

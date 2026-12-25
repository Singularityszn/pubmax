import { beforeEach, describe, expect, it, vi } from "vitest";

// Handler-level coverage for app/api/ratings/route.ts. The route selects the
// in-memory ratings store, pinned deterministically at the @/lib/supabase seam
// (isSupabaseConfigured() === false) — the house pattern (see
// notificationsRoute / profileOwnershipRoute); backend selection reads
// SUPABASE_*, never NODE_ENV.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

import { GET, POST } from "@/app/api/ratings/route";
import { __resetMemoryRatings } from "@/lib/ratingsStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { RatingSummary } from "@/lib/ratings";
import { defined } from "@/__tests__/helpers/defined";

const URL_BASE = "http://localhost/api/ratings";

function get(query: string): Promise<Response> {
  return GET(new Request(`${URL_BASE}?${query}`));
}
function post(body: unknown): Promise<Response> {
  return POST(
    new Request(URL_BASE, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

// Unique handles per test so the in-memory rate limiter (per handle+ip window)
// never bleeds across cases.
let seq = 0;
function freshHandle(): string {
  return `rater${++seq}${Date.now().toString(36)}`;
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryRatings();
  __resetPintDrops();
});

describe("POST /api/ratings — validation", () => {
  it("accepts venueId as the ref for a venue rating", async () => {
    const res = await post({
      kind: "venue",
      venueId: "venue-1",
      handle: freshHandle(),
      rating: 4,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ref: string }).ref).toBe("venue-1");
  });
});

describe("POST /api/ratings — writes", () => {
  it("stores a vote and returns the fresh summary (hidden under the floor)", async () => {
    const res = await post({ kind: "drink", ref: "beer-1", venueId: "v1", handle: freshHandle(), rating: 4.5 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ref: string; summary: RatingSummary };
    expect(body.ref).toBe("beer-1");
    expect(body.summary.count).toBe(1);
    expect(body.summary.average).toBe(4.5);
    expect(body.summary.shown).toBe(false); // 1 vote < the 10-vote floor
  });

  it("re-rating upserts (the latest vote replaces the old one)", async () => {
    const handle = freshHandle();
    await post({ kind: "venue", ref: "v1", handle, rating: 2 });
    const res = await post({ kind: "venue", ref: "v1", handle, rating: 5 });
    const body = (await res.json()) as { summary: RatingSummary };
    expect(body.summary.count).toBe(1);
    expect(body.summary.average).toBe(5);
  });

  it("429s a handle hammering the endpoint", async () => {
    const handle = freshHandle();
    let last = 200;
    for (let i = 0; i < 12; i++) {
      last = (await post({ kind: "venue", ref: "v1", handle, rating: 4 })).status;
    }
    expect(last).toBe(429);
  });

  it("429s one IP minting a fresh handle per vote", async () => {
    // A new handle is a new per-handle budget, so only the per-IP one bounds
    // this loop. Its own address keeps the other cases' budget untouched.
    const statuses: number[] = [];
    for (let i = 0; i < 45; i++) {
      const res = await POST(
        new Request(URL_BASE, {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.77" },
          body: JSON.stringify({ kind: "venue", ref: "v-stuffed", handle: freshHandle(), rating: 1 }),
        }),
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 40).every((status) => status === 200)).toBe(true);
    expect(statuses.slice(40).every((status) => status === 429)).toBe(true);
    const summary = await get("kind=venue&refs=v-stuffed");
    const body = (await summary.json()) as { summaries: Record<string, RatingSummary> };
    expect(defined(body.summaries["v-stuffed"]).count).toBe(40);
  });
});

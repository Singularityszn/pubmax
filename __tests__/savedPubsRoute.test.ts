import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Handler-level coverage for app/api/saved-pubs/route.ts. The route selects the
// process-memory savedPubsStore, pinned deterministically at the @/lib/supabase
// seam (isSupabaseConfigured() === false) — NOT via a NODE_ENV stub, which Vite
// bakes at transform time (a runtime stub is a silent no-op under a production
// build; backend selection reads SUPABASE_*, never NODE_ENV). See
// profileOwnershipRoute / pintDrops for the house pattern. The DTO enrichment
// still resolves a real venue NAME + map url through lib/venueIndex (the bundled
// dataset, read from disk server-side). We pull one real (id, name) from that
// index up front so the "venue names present in the DTO" assertion is exact.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

import { POST } from "@/app/api/saved-pubs/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemorySavedPubs } from "@/lib/savedPubsStore";
import * as venueIndex from "@/lib/venueIndex";
import { getVenueIndex } from "@/lib/venueIndex";
import { defined } from "@/__tests__/helpers/defined";

const URL_BASE = "http://localhost/api/saved-pubs";

let REAL_VENUE_ID = "";
const NON_PUB_VENUE_ID = "food-best-turkish-kebab";

function expectNoStore(res: Response): void {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
}

beforeAll(async () => {
  const { resolveVenue: realResolveVenue } =
    await vi.importActual<typeof import("@/lib/venueIndex")>("@/lib/venueIndex");
  vi.spyOn(venueIndex, "resolveVenue").mockImplementation(async (id) => {
    if (id === NON_PUB_VENUE_ID) {
      return {
        id,
        name: "Best Turkish Kebab",
        borough: "Westminster",
        lat: 51.513,
        lng: -0.132,
        kind: "food",
      };
    }
    return realResolveVenue(id);
  });
  const index = await getVenueIndex();
  const [id] = defined([...index.entries()][0]);
  REAL_VENUE_ID = id;
});

function post(body: unknown, headers?: Record<string, string>): Promise<Response> {
  return POST(
    new Request(URL_BASE, { method: "POST", body: JSON.stringify(body), headers }),
  );
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemorySavedPubs();
  __resetPintDrops();
});

describe("POST /api/saved-pubs (toggle)", () => {
  it("toggles a save ON then OFF for the same (handle, venue, list)", async () => {
    const on = await post({ handle: "ale", venueId: REAL_VENUE_ID, listType: "Want to Visit" });
    expect(on.status).toBe(200);
    expectNoStore(on);
    expect((await on.json()).saved).toHaveLength(1);

    const off = await post({ handle: "ale", venueId: REAL_VENUE_ID, listType: "Want to Visit" });
    expect(off.status).toBe(200);
    expect((await off.json()).saved).toHaveLength(0);
  });

  it("429s the 9th save from one device across handles", async () => {
    const headers = { "x-forwarded-for": "192.0.2.55" };
    let last: Response | undefined;
    for (let i = 0; i < 9; i++) {
      last = await post(
        { handle: `device-${i}`, venueId: REAL_VENUE_ID, listType: "Historic" },
        headers,
      );
    }
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({
      error: "Too many saves, slow down.",
      code: "RATE_LIMITED",
      retryable: true,
    });
  });

  it("never leaks actor_hash/status/moderation fields in the saved DTO", async () => {
    const res = await post(
      { handle: "ale", venueId: REAL_VENUE_ID, listType: "Historic", note: "hi" },
      { "x-forwarded-for": "198.51.100.77" },
    );
    const { saved } = await res.json();
    const blob = JSON.stringify(saved);
    // The public DTO is exactly these fields (note optional, present here).
    expect(Object.keys(saved[0]).sort()).toEqual([
      "listType",
      "note",
      "savedAt",
      "venueId",
      "venueMapUrl",
      "venueName",
    ]);
    expect(blob).not.toMatch(/actor_?hash/i);
    expect(blob).not.toMatch(/profile_?id/i);
    expect(blob).not.toMatch(/"status"/);
    expect(blob).not.toContain("198.51.100.77");
  });
});

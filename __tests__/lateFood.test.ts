import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/late-food/route";
import {
  LATE_FOOD_AREAS,
  getLateFoodForArea,
  isLateFoodOpenAt,
  normalizeLateFoodArea,
  rankFoodHandoff,
  type LateFoodApiSuccessResponse,
} from "@/lib/lateFood";

// Inside the 2026-12-16 review window. 2026-12-18T00:00Z is midnight on a Friday in
// London, inside Balans No.60's Thursday service; 05:00Z is after it.
const SNAPSHOT_NOW = Date.parse("2026-12-16T16:00:00.000Z");
const THURSDAY_LATE = "2026-12-18T00:00:00.000Z";
const FRIDAY_MORNING = "2026-12-18T05:00:00.000Z";

describe("rankFoodHandoff", () => {
  it("orders by walking time and leaves an unmeasured detour last", () => {
    const candidates = [
      { id: "far", walkingDetour: { minutes: 14 } },
      { id: "nearest", walkingDetour: { minutes: 3 } },
      { id: "unknown", walkingDetour: { minutes: null } },
      { id: "middle", walkingDetour: { minutes: 8 } },
      { id: "near", walkingDetour: { minutes: 5 } },
    ];

    expect(rankFoodHandoff(candidates).map((c) => c.id)).toEqual([
      "nearest",
      "near",
      "middle",
      "far",
      "unknown",
    ]);
    expect(candidates.map((c) => c.id)).toEqual([
      "far",
      "nearest",
      "unknown",
      "middle",
      "near",
    ]);
  });
});

describe("late-food evidence catalogue", () => {
  it("represents all 20 Night Areas and serves only an option whose review is current", () => {
    expect(LATE_FOOD_AREAS).toHaveLength(20);
    expect(normalizeLateFoodArea("shoreditch")).toBe("shoreditch");
    expect(
      getLateFoodForArea("victoria", [], { now: SNAPSHOT_NOW }),
    ).toHaveLength(1);
    expect(
      getLateFoodForArea("islington", [], { now: SNAPSHOT_NOW }),
    ).toEqual([]);
    expect(
      getLateFoodForArea("shoreditch", [], { now: SNAPSHOT_NOW }),
    ).toMatchObject([{ name: "Honest Burgers Spitalfields" }]);
    expect(
      getLateFoodForArea("barnes", [], { now: SNAPSHOT_NOW }),
    ).toEqual([]);
  });

  it("uses structured London hours and never treats unknown dietary evidence as a match", () => {
    const terminal = getLateFoodForArea("piccadilly-soho", [], {
      now: SNAPSHOT_NOW,
    })[0]!;
    expect(isLateFoodOpenAt(terminal.hours, THURSDAY_LATE)).toBe(
      true,
    );
    expect(isLateFoodOpenAt(terminal.hours, FRIDAY_MORNING)).toBe(
      false,
    );
    expect(
      getLateFoodForArea("piccadilly-soho", ["vegan"], { now: SNAPSHOT_NOW }),
    ).toEqual([]);
  });

  it("filters an evidenced option when it is closed at the requested time", () => {
    expect(
      getLateFoodForArea("piccadilly-soho", [], {
        now: SNAPSHOT_NOW,
        at: THURSDAY_LATE,
      }),
    ).toHaveLength(1);
    expect(
      getLateFoodForArea("piccadilly-soho", [], {
        now: SNAPSHOT_NOW,
        at: FRIDAY_MORNING,
      }),
    ).toEqual([]);
  });
});

describe("GET /api/late-food", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(SNAPSHOT_NOW));
  });

  afterEach(() => vi.useRealTimers());

  it("uses requested time and the actual final-stop origin", async () => {
    const response = await GET(
      new Request(
        `http://localhost/api/late-food?near=soho&at=${encodeURIComponent(THURSDAY_LATE)}&fromLat=51.5105&fromLng=-0.134&limit=1`,
      ),
    );
    const body: LateFoodApiSuccessResponse = await response.json();

    expect(response.status).toBe(200);
    // Curated static terminals; body is a pure function of the query + deploy → CDN-cacheable.
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=3600");
    expect(response.headers.get("Cache-Control")).toContain(
      "stale-while-revalidate",
    );
    expect(body.requestedAt).toBe(THURSDAY_LATE);
    expect(body.terminals).toEqual([
      expect.objectContaining({
        area: "piccadilly-soho",
        openAtRequestedTime: true,
        walkingDetour: expect.objectContaining({
          basis: "straight-line-from-final-stop",
        }),
      }),
    ]);
    expect(body.rankingSignals).toEqual(
      expect.arrayContaining([
        "open_at_requested_time",
        "distance_from_actual_final_stop",
      ]),
    );
  });

  it("returns honest empty coverage when the grounded option is closed", async () => {
    const response = await GET(
      new Request(
        "http://localhost/api/late-food?near=victoria&at=2026-12-18T03%3A00%3A00.000Z",
      ),
    );
    const body: LateFoodApiSuccessResponse = await response.json();
    expect(response.status).toBe(200);
    expect(body.area).toBe("victoria");
    expect(body.terminals).toEqual([]);
    expect(body.missingEvidence).toContain("eligible_late_food_options");
  });
});

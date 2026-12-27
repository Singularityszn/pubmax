import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { expectedClosedIds } from "@/__tests__/helpers/expectedClosures";

import type { WeeklyOpeningHours } from "@/lib/busyness";

import { parseOsmOpeningHours } from "@/lib/osmOpeningHours";
import { loadHistoricPubs } from "@/lib/historic";
import { quietPintCandidates } from "@/lib/quietPint";
import { offeredPlanPubs, planVenueOptions } from "@/lib/planVenueOptions";
import { readSpoonsValue } from "@/lib/spoonsValue.server";
import { omitClosedCuratedVenues, omitVerifiedClosedPubs } from "@/lib/verifiedClosedPubs";
import {
  PLACES_VERIFY_JOB_CAP_USD,
  decideIdOnlyPlaceMatch,
  isInShoreditchCoffeeBox,
  osmHoursVerdict,
  curatedVenueIdsForClosedOsmRefs,
  mergeClosedOsmRefs,
  osmRefFromLayerId,
  placesNameMatchesOsm,
  placesRequestWithinBudget,
  restoreQuotasUntilVerified,
  resumedDetailsBaseline,
  pubClosureVerdict,
  projectedPlacesSpendUsd,
  textQueryForOsmVenue,
} from "@/lib/placesVerification";

it("offers no closed pub in the plan search, the Wetherspoons ranking or a quiet pint, and marks its history closed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z"));
    const closed = expectedClosedIds();
    const slim = JSON.parse(readFileSync(path.join(process.cwd(), "public/data/venues_slim.json"), "utf8")) as { rows: { id: string }[] };
    expect(slim.rows.some(({ id }) => closed.has(id))).toBe(true);
    expect(offeredPlanPubs(planVenueOptions(slim)).filter(({ id }) => closed.has(id))).toEqual([]);
    const { pack } = await readSpoonsValue();
    expect(pack?.rows.length).toBeGreaterThan(0);
    expect(pack?.rows.filter(({ venueId }) => venueId && closed.has(venueId))).toEqual([]);
    const historicPubs = await loadHistoricPubs();
    const history = historicPubs.filter(({ venueId }) => venueId && closed.has(venueId));
    expect(quietPintCandidates(historicPubs).length).toBeGreaterThan(0);
    expect(quietPintCandidates(historicPubs).filter(({ venueId }) => closed.has(venueId))).toEqual([]);
    expect(history.map(({ name }) => name)).toContain("Spotted Dog");
    expect(history.filter(({ venueStatus }) => venueStatus !== "closed" && venueStatus !== "demolished")).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

describe("Places id-only match", () => {
  it("skips two different place ids instead of guessing", () => {
    expect(
      decideIdOnlyPlaceMatch(["ChIJabcdefghij123456", "ChIJzyxwvutsrq123456"]),
    ).toEqual({ outcome: "skipped", reason: "ambiguous" });
  });

  it("queries by name and postcode, and by coordinates when OSM has no postcode", () => {
    expect(
      textQueryForOsmVenue({
        name: "The Crown",
        address: "12 High Street, London EC2A 3AY",
        lat: 51.525,
        lng: -0.08,
      }),
    ).toBe("The Crown EC2A 3AY");
    expect(
      textQueryForOsmVenue({
        name: "The Crown",
        address: "12 High Street",
        lat: 51.52512,
        lng: -0.08123,
      }),
    ).toBe("The Crown 51.52512 -0.08123");
  });
});

describe("a pub is closed only on a name-confirmed match", () => {
  it("closes a pub when Google says closed and the names match", () => {
    expect(pubClosureVerdict("CLOSED_PERMANENTLY", "The Crown & Anchor", "Crown and Anchor")).toBe("closed");
    expect(placesNameMatchesOsm("The Queen's Head", "Queens Head")).toBe(true);
  });

  it("sends a closed listing with another name to review instead of hiding the pub", () => {
    expect(pubClosureVerdict("CLOSED_PERMANENTLY", "Crown & Anchor", "The Crown")).toBe("closed_unconfirmed");
    expect(pubClosureVerdict("CLOSED_PERMANENTLY", "The Crown", null)).toBe("closed_unconfirmed");
    expect(pubClosureVerdict("CLOSED_PERMANENTLY", "", "")).toBe("closed_unconfirmed");
  });
});

describe("verified closed pubs stay out of the drawable set", () => {
  const pubs = [
    { id: "venue-uk-n111", name: "Open Arms" },
    { id: "venue-uk-n222", name: "Gone Arms" },
    { id: "venue-osm-w333", name: "Also Gone" },
  ];

  it("hides permanently closed refs and leaves every other row", () => {
    const hidden = omitVerifiedClosedPubs(pubs, new Set(["n222", "w333"]));
    expect(hidden.map((pub) => pub.id)).toEqual(["venue-uk-n111"]);
    expect(pubs).toHaveLength(3);
    expect(osmRefFromLayerId("venue-osm-n222")).toBe("n222");
    expect(osmRefFromLayerId("venue-ie-w294962764")).toBe("w294962764");
  });
});

describe("cafe hours are checked, never copied", () => {
  it("disagrees only when OSM has readable hours that differ on a day", () => {
    const places: WeeklyOpeningHours = {
      0: [{ opens: "07:30", closes: "16:30" }],
      1: [{ opens: "06:30", closes: "18:00" }],
    };
    expect(osmHoursVerdict(parseOsmOpeningHours("Mo 06:30-18:00"), places)).toBe("disagree");
    expect(
      osmHoursVerdict(parseOsmOpeningHours("Mo 06:30-18:00; Su 07:30-16:30"), places),
    ).toBe("agree");
  });
});

describe("Shoreditch coffee box and spend cap", () => {
  it("includes the pilot box and excludes a pub-shaped point outside it", () => {
    expect(isInShoreditchCoffeeBox(51.525, -0.078)).toBe(true);
    expect(isInShoreditchCoffeeBox(51.5, -0.078)).toBe(false);
  });

  it("stops when Place Details Pro would pass the job cap", () => {
    const projected = projectedPlacesSpendUsd({
      proCalls: 3650,
      enterpriseCalls: 0,
      proAlreadyUsed: 5000,
    });
    expect(projected).toBeGreaterThan(PLACES_VERIFY_JOB_CAP_USD);
  });
});

describe("closed pubs stay hidden across a partial rerun", () => {
  it("keeps a prior closure the new run did not re-check", () => {
    expect(mergeClosedOsmRefs({
      previous: ["n1", "n2"],
      confirmedClosed: ["w9"],
      confirmedOperational: [],
    })).toEqual(["n1", "n2", "w9"]);
  });

  it("resolves the curated owner of a closed OSM ref and leaves every other owner", () => {
    const ids = curatedVenueIdsForClosedOsmRefs(
      [
        { osmRef: "n1", curatedVenueId: "venue-owner" },
        { osmRef: "n2", curatedVenueId: "venue-open" },
        { osmRef: "n3", curatedVenueId: "" },
      ],
      new Set(["n1", "n3"]),
    );
    expect(ids).toEqual(["venue-owner"]);
    expect(omitClosedCuratedVenues(
      [{ id: "venue-owner" }, { id: "venue-open" }],
      new Set(ids),
    )).toEqual([{ id: "venue-open" }]);
  });

  it("retries quota restoration and clears nothing until both limits match", async () => {
    const seen: string[] = [];
    await expect(restoreQuotasUntilVerified({
      attempts: 2,
      expectedSearch: "100",
      expectedDetails: "60",
      attempt: async () => {
        seen.push("try");
        if (seen.length === 1) throw new Error("transient");
        return { search: "100", details: "60" };
      },
    })).resolves.toEqual({ search: "100", details: "60" });
    await expect(restoreQuotasUntilVerified({
      attempts: 1,
      expectedSearch: "100",
      expectedDetails: "60",
      attempt: async () => ({ search: "500", details: "500" }),
    })).rejects.toThrow(/mismatch/);
  });
});

describe("a UK Details run resumes within its cap", () => {
  it("refuses lagged usage that can mask another client's requests", () => {
    expect(() => resumedDetailsBaseline({
      measured: 4700, // 4,130 baseline + 500 reflected own attempts + 70 foreign calls
      checkpointPrior: 4130,
      checkpointAttempts: 1000,
    })).toThrow(/checkpoint usage differs/);
  });

  it("skips a venue when a retry would pass the cap instead of failing the job", async () => {
    let reserved = 0;
    const statuses: number[] = [];
    await expect(placesRequestWithinBudget({
      attempts: 4,
      pace: async () => {},
      reserve: () => {
        if (reserved === 1) return false;
        reserved += 1;
        return true;
      },
      release: () => {},
      send: async () => {
        statuses.push(429);
        return { status: 429, body: {} };
      },
      backoff: async () => {},
    })).resolves.toBeNull();
    expect(statuses).toEqual([429]);
  });

  it("keeps an attempt reserved when a sent request times out", async () => {
    const hanging = createServer(() => {});
    await new Promise<void>((resolve) => hanging.listen(0, "127.0.0.1", resolve));
    const { port } = hanging.address() as AddressInfo;
    let reserved = 0;
    try {
      await expect(placesRequestWithinBudget({
        attempts: 4,
        pace: async () => {},
        reserve: () => {
          reserved += 1;
          return true;
        },
        release: () => {
          reserved -= 1;
        },
        send: async () => {
          const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(50) });
          return { status: response.status, body: {} };
        },
        backoff: async () => {},
      })).rejects.toThrow();
      expect(reserved).toBe(1);
    } finally {
      hanging.closeAllConnections();
      await new Promise((resolve) => hanging.close(resolve));
    }
  });
});

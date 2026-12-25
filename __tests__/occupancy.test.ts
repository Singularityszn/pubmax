import { describe, expect, it } from "vitest";

import { addLinkAwareDestination } from "@/lib/addLink";
import { ARRIVAL_FROM_PARAM } from "@/lib/arrivalWelcome";
import { BUSYNESS_VALUES } from "@/lib/visitReports";
import {
  OCCUPANCY_FRESH_WINDOW_MS,
  OCCUPANCY_LEVELS,
  OCCUPANCY_LEVEL_LABELS,
  OCCUPANCY_RETAKE_WINDOW_MS,
  occupancyAnswerAfter,
  occupancyFromBusyness,
  occupancyLevelFromSql,
  occupancyLevelToSql,
  occupancyNowFromReports,
  occupancyReadState,
  occupancyReadingLine,
  occupancySignInHref,
  occupancyToBusyness,
  occupancyWriteReceiptLine,
} from "@/lib/occupancy";

const NOW = Date.parse("2026-08-16T18:00:00.000Z");

function report(
  level: (typeof OCCUPANCY_LEVELS)[number],
  reportedAtMs: number,
  reporterUserId = "user-a",
  extra?: { hiddenAt?: string; id?: string },
) {
  return {
    venueId: "venue-1",
    level,
    reportedAt: new Date(reportedAtMs).toISOString(),
    reporterUserId,
    source: "crowd" as const,
    ...extra,
  };
}

describe("occupancy vocabulary", () => {
  it("holds the three R-011 buttons and maps them onto visit-report busyness", () => {
    expect(OCCUPANCY_LEVELS).toEqual(["empty", "some-seats", "full"]);
    expect(OCCUPANCY_LEVEL_LABELS.empty).toBe("Empty");
    expect(OCCUPANCY_LEVEL_LABELS["some-seats"]).toBe("Some seats");
    expect(OCCUPANCY_LEVEL_LABELS.full).toBe("Full");

    expect(occupancyToBusyness("empty")).toBe("quiet");
    expect(occupancyToBusyness("some-seats")).toBe("steady");
    expect(occupancyToBusyness("full")).toBe("rammed");
    expect(occupancyFromBusyness("quiet")).toBe("empty");
    expect(occupancyFromBusyness("steady")).toBe("some-seats");
    expect(occupancyFromBusyness("rammed")).toBe("full");
    expect(BUSYNESS_VALUES.map(occupancyFromBusyness)).toEqual([
      ...OCCUPANCY_LEVELS,
    ]);
    expect(occupancyLevelToSql("empty")).toBe("empty");
    expect(occupancyLevelToSql("some-seats")).toBe("some_seats");
    expect(occupancyLevelToSql("full")).toBe("full");
    expect(occupancyLevelFromSql("some_seats")).toBe("some-seats");
    expect(occupancyLevelFromSql("quiet")).toBe("empty");
  });
});

describe("occupancy 90-minute now rule", () => {
  it("uses only reports inside 90 minutes and prints their age", () => {
    expect(OCCUPANCY_FRESH_WINDOW_MS).toBe(90 * 60 * 1000);
    expect(OCCUPANCY_RETAKE_WINDOW_MS).toBe(15 * 60 * 1000);

    const fresh = occupancyNowFromReports(
      [
        report("empty", NOW - 12 * 60 * 1000),
        report("full", NOW - 91 * 60 * 1000),
      ],
      NOW,
    );
    expect(fresh.now).toBe("empty");
    expect(fresh.ageMinutes).toBe(12);
    expect(fresh.reportersLast90).toBe(1);
    expect(fresh.degraded).toBe(false);
    expect(occupancyReadState(fresh)).toBe("fresh");
    expect(occupancyReadingLine(fresh)).toBe("Empty · 12 min ago · 1 person");

    const stale = occupancyNowFromReports(
      [report("full", NOW - 91 * 60 * 1000)],
      NOW,
    );
    expect(stale.now).toBeNull();
    expect(stale.ageMinutes).toBeNull();
    expect(stale.reportersLast90).toBe(0);
    expect(occupancyReadState(stale)).toBe("stale");
    expect(occupancyReadingLine(stale)).toBe("No fresh reading");

    const none = occupancyNowFromReports([], NOW);
    expect(occupancyReadState(none)).toBe("none");
    expect(occupancyReadingLine(none)).toBe("No fresh reading");

    const failed = occupancyNowFromReports([], NOW, { degraded: true });
    expect(failed.degraded).toBe(true);
    expect(occupancyReadState(failed)).toBe("degraded");
    expect(occupancyReadingLine(failed)).not.toBe("No fresh reading");
  });

  it("counts one drinker's retakes once, never as corroboration", () => {
    // The retake merge spans 15 minutes inside a 90-minute window, so one
    // person tapping every quarter of an hour holds six rows.
    const alone = occupancyNowFromReports(
      [0, 15, 30, 45, 60, 75].map((minutes) =>
        report("full", NOW - minutes * 60 * 1000, "user-a"),
      ),
      NOW,
    );
    expect(alone.reportersLast90).toBe(1);
    expect(occupancyReadingLine(alone)).toBe("Full · just now · 1 person");

    const twoOfThem = occupancyNowFromReports(
      [
        report("full", NOW - 1 * 60 * 1000, "user-a"),
        report("full", NOW - 16 * 60 * 1000, "user-a"),
        report("full", NOW - 31 * 60 * 1000, "user-a"),
        report("full", NOW - 4 * 60 * 1000, "user-b"),
      ],
      NOW,
    );
    expect(twoOfThem.reportersLast90).toBe(2);
    expect(occupancyReadingLine(twoOfThem)).toBe("Full · 1 min ago · 2 people");
  });

  it("lands a completed sign-in back on that pub's map sheet", () => {
    // The whole loop: the row's own href, read the way /login reads its query,
    // then answered by the destination rule the page asks. A `sel` that leaked
    // out as a login query, or an account-page landing, both fail here.
    const url = new URL(
      occupancySignInHref("venue-16pnwmm"),
      "https://pubmaxxing.com",
    );
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("sel")).toBeNull();
    const from = url.searchParams.get(ARRIVAL_FROM_PARAM);
    expect(from).toBe("/map?sel=venue-16pnwmm");
    expect(addLinkAwareDestination("signin", from, "/u/you")).toBe(
      "/map?sel=venue-16pnwmm",
    );
  });

  it("thanks the tap even when the read-back cannot name a now reading", () => {
    const degraded = occupancyNowFromReports([], NOW, { degraded: true });
    expect(occupancyWriteReceiptLine("full", degraded)).toBe(
      "Thanks - Full, just now",
    );
    const named = occupancyNowFromReports([report("some-seats", NOW)], NOW);
    expect(occupancyWriteReceiptLine("full", named)).toBe(
      "Thanks - Some seats, just now",
    );
  });

  it("never ages a degraded or empty answer into a claim", () => {
    const failed = occupancyNowFromReports([], NOW, { degraded: true });
    expect(occupancyAnswerAfter(failed, 30 * 60 * 1000)).toEqual(failed);

    const none = occupancyNowFromReports([], NOW);
    expect(occupancyAnswerAfter(none, 30 * 60 * 1000)).toEqual(none);

    const fresh = occupancyNowFromReports([report("empty", NOW)], NOW);
    expect(occupancyAnswerAfter(fresh, -5 * 60 * 1000).ageMinutes).toBe(0);
    expect(occupancyAnswerAfter(fresh, Number.NaN).ageMinutes).toBe(0);
  });

  it("never paints a hidden report as the pub's now reading", () => {
    const hidden = occupancyNowFromReports(
      [
        report("full", NOW - 2 * 60 * 1000, "user-a", {
          hiddenAt: new Date(NOW).toISOString(),
          id: "hidden-1",
        }),
        report("some-seats", NOW - 8 * 60 * 1000, "user-b", { id: "open-1" }),
      ],
      NOW,
    );
    expect(hidden.now).toBe("some-seats");
    expect(hidden.reportersLast90).toBe(1);
    expect(hidden.id).toBe("open-1");
  });
});

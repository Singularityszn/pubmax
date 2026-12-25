import { describe, expect, it } from "vitest";

import {
  WORK_FRIENDLY_VENUE_KINDS,
  cheapestNearEmptyLine,
  CONCIERGE_TOOL_DEFINITIONS,
  isWorkFriendlyVenueKind,
  venueDrinksAnswerLine,
  venueDrinksEmptyLine,
} from "@/lib/ask/conciergeTools";

describe("cheapest_pint_near policy", () => {
  it("never offers a viewer-position parameter", () => {
    const definition = CONCIERGE_TOOL_DEFINITIONS.find(
      (tool) => tool.function.name === "cheapest_pint_near",
    );
    const properties = Object.keys(
      (definition?.function.parameters as { properties: Record<string, unknown> })
        .properties,
    );
    expect(properties).not.toContain("lat");
    expect(properties).not.toContain("lng");
    expect(properties).toEqual(["venueId", "venueName", "area", "limit"]);
  });

  it("separates an empty area from a read that failed", () => {
    const anchor = { kind: "area", area: "Camden" } as const;
    expect(cheapestNearEmptyLine(anchor, "ready")).toContain("No pint prices");
    const failed = cheapestNearEmptyLine(anchor, "unavailable");
    expect(failed).toContain("couldn't read");
    expect(failed).not.toContain("No pint prices");
  });
});

describe("venue_drinks policy", () => {
  it("names a failed read even when a figure is still on record", () => {
    expect(
      venueDrinksAnswerLine({ venueName: "The Lamb", figures: 2, read: "ready" }),
    ).toBe("The Lamb: 2 drink figures on record.");
    const degraded = venueDrinksAnswerLine({
      venueName: "The Lamb",
      figures: 1,
      read: "unavailable",
    });
    expect(degraded).toContain("Some drink prices could not be read");
    expect(degraded).toContain("1 drink figure on record");
    expect(
      venueDrinksAnswerLine({ venueName: "The Lamb", figures: 0, read: "unavailable" }),
    ).toBe(venueDrinksEmptyLine("The Lamb", "unavailable"));
  });
});

describe("find_desk policy", () => {
  it("answers only from work-friendly kinds, never a pub", () => {
    expect(WORK_FRIENDLY_VENUE_KINDS).toEqual(["cafe", "coworking", "library"]);
    expect(isWorkFriendlyVenueKind("pub")).toBe(false);
    expect(isWorkFriendlyVenueKind("bar")).toBe(false);
    expect(isWorkFriendlyVenueKind("cafe")).toBe(true);
    expect(isWorkFriendlyVenueKind(undefined)).toBe(false);
  });
});

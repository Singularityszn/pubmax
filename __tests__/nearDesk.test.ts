import { describe, expect, it } from "vitest";

import {
  deskAnswerHeadline,
  deskEmptyLine,
  deskHoursCaption,
  deskLaptopCaption,
  deskWifiCaption,
  rankDeskNearMe,
  type DeskPoint,
} from "@/lib/nearDesk";
import { parseOsmOpeningHours } from "@/lib/osmOpeningHours";
import { evaluateOpenState } from "@/lib/busyness";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import type { VenueKind } from "@/lib/venues";

const here = { lat: 51.5136, lng: -0.1365 };

function desk(
  id: string,
  kind: VenueKind,
  dLat: number,
  dLng: number,
  extras: Partial<DeskPoint> = {},
): DeskPoint {
  return {
    id,
    name: extras.name ?? id,
    lat: here.lat + dLat,
    lng: here.lng + dLng,
    kind,
    wifi: extras.wifi ?? "unknown",
    laptop: extras.laptop ?? "unknown",
    openingHours: extras.openingHours ?? null,
    hoursRaw: extras.hoursRaw ?? null,
    address: extras.address ?? "",
  };
}

describe("parseOsmOpeningHours", () => {
  it("parses weekday ranges and weekend lists", () => {
    const hours = parseOsmOpeningHours("Mo-Fr 08:00-16:00; Sa, Su 09:00-16:00");
    expect(hours).not.toBeNull();
    expect(evaluateOpenState({
      now: new Date("2026-08-17T10:00:00.000Z"),
      timeZone: "Europe/London",
      openingHours: hours ?? undefined,
    })).toBe(true);
    expect(evaluateOpenState({
      now: new Date("2026-08-17T06:30:00.000Z"),
      timeZone: "Europe/London",
      openingHours: hours ?? undefined,
    })).toBe(false);
    expect(evaluateOpenState({
      now: new Date("2026-08-16T10:30:00.000Z"),
      timeZone: "Europe/London",
      openingHours: hours ?? undefined,
    })).toBe(true);
  });

  it("reads a day no rule mentions as closed, never unknown", () => {
    const hours = parseOsmOpeningHours("Mo-Fr 08:00-17:00");
    expect(hours?.[0]).toEqual([]);
    // 2026-08-16 is a Sunday.
    expect(evaluateOpenState({
      now: new Date("2026-08-16T12:00:00.000Z"),
      timeZone: "Europe/London",
      openingHours: hours ?? undefined,
    })).toBe(false);
  });
});

describe("rankDeskNearMe", () => {
  it("ranks by walkable ring first, then wifi, then laptop, then open now", () => {
    const closedHours = parseOsmOpeningHours("Mo-Fr 08:00-09:00");
    const openHours = parseOsmOpeningHours("Mo-Su 00:00-24:00");
    const now = new Date("2026-08-17T12:00:00.000Z");
    const venues: DeskPoint[] = [
      desk("far-wifi", "cafe", 0.008, 0, { wifi: "yes", name: "Far Wifi" }),
      desk("near-unknown", "cafe", 0.001, 0, { name: "Near Unknown" }),
      desk("near-wifi", "cafe", 0.001, 0.0001, { wifi: "yes", name: "Near Wifi" }),
      desk("near-wifi-laptop", "cafe", 0.001, 0.0002, {
        wifi: "yes",
        laptop: "allowed",
        name: "Near Wifi Laptop",
      }),
      desk("near-wifi-laptop-open", "cafe", 0.001, 0.0003, {
        wifi: "yes",
        laptop: "allowed",
        openingHours: openHours,
        name: "Near Open",
      }),
      desk("near-wifi-laptop-closed", "cafe", 0.001, 0.0004, {
        wifi: "yes",
        laptop: "allowed",
        openingHours: closedHours,
        name: "Near Closed",
      }),
    ];
    const answer = rankDeskNearMe(here.lat, here.lng, venues, { now, observedAt: "2026-08-16" });
    expect(answer.scope).toBe("walkable");
    expect(answer.hero?.name).toBe("Near Open");
    expect(answer.cards.map((card) => card.name)).toEqual([
      "Near Open",
      "Near Wifi Laptop",
      "Near Closed",
      "Near Wifi",
      "Near Unknown",
    ]);
    expect(answer.cards.every((card) => card.amenityLines.length > 0)).toBe(true);
    expect(answer.cards[0]?.openNow).toBe(true);
    expect(answer.cards.find((card) => card.name === "Near Closed")?.openNow).toBe(false);
  });

  it("keeps a desk visible and hides its open status when the pack is stale", () => {
    const venue = desk("fixture-desk", "cafe", 0.001, 0, {
      openingHours: parseOsmOpeningHours("24/7"),
    });
    const now = new Date("2026-08-31T12:00:00Z");
    expect(rankDeskNearMe(here.lat, here.lng, [venue], { now, observedAt: "2026-08-01" }).hero)
      .toMatchObject({ openNow: "unknown", hoursCaption: "Hours unknown" });
    expect(rankDeskNearMe(here.lat, here.lng, [venue], { now, observedAt: "2026-08-02" }).hero)
      .toMatchObject({ openNow: true, hoursCaption: "Open all day" });
  });
});

describe("desk copy", () => {
  it("keeps empty and amenity lines in house voice", () => {
    expect(deskEmptyLine()).toBe(
      "No work spots listed within 2.5 km. Try another area or work spot type.",
    );
    expect(deskEmptyLine("coworking", "Clapham")).toBe(
      "No coworking spaces listed within 2.5 km of Clapham. Try another type or area.",
    );
    expect(deskWifiCaption("yes")).toBe("Wi-Fi listed");
    expect(deskWifiCaption("no")).toBe("Internet access marked no");
    expect(deskWifiCaption("unknown")).toBe("Wi-Fi not stated");
    expect(deskLaptopCaption("allowed")).toBe("Laptop use listed");
    expect(deskLaptopCaption("unknown")).toBe("Laptop use not stated");
    expect(deskHoursCaption(null)).toBe("Hours unknown");
    expect(deskAnswerHeadline({ scope: "walkable" })).toBe("Somewhere to sit near you");
    expect(deskAnswerHeadline({ scope: "widened" })).toBe("Nearest work spots, a bit further out");
    expect(deskAnswerHeadline({ scope: "walkable", patchLabel: "Soho" })).toBe(
      "Somewhere to sit around Soho",
    );
    expect(deskAnswerHeadline({ scope: "widened", patchLabel: "Brixton", kindFilter: "coworking" }))
      .toBe("Coworking spaces around Brixton");
    for (const line of [
      deskEmptyLine(),
      deskAnswerHeadline({ scope: "walkable" }),
    ]) {
      expect(line).not.toMatch(/[\u2014\u2013]/);
      expect(line).not.toMatch(/!/);
    }
  });
});

describe("desk analytics", () => {
  it("accepts closed mode and outcome props and drops coordinates", () => {
    expect(sanitizeEvent("near_mode_switched", {
      mode: "desk",
      latitude: 51.5,
      handle: "karan",
    })).toEqual({
      name: "near_mode_switched",
      props: { mode: "desk" },
    });
    expect(sanitizeEvent("desk_answer_served", {
      outcome: "thin",
      venueId: "venue-osm-n1",
    })).toEqual({
      name: "desk_answer_served",
      props: { outcome: "thin" },
    });
    expect(sanitizeEvent("near_mode_switched", { mode: "work" })).toBeNull();
    expect(sanitizeEvent("desk_answer_served", { outcome: "busy" })).toBeNull();
  });
});

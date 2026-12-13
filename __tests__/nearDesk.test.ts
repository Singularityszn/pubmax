import { describe, expect, it } from "vitest";

import {
  DESK_MODE_KINDS,
  deskAnswerHeadline,
  deskEmptyLine,
  deskLoadFailedLine,
  deskHoursCaption,
  deskLaptopCaption,
  deskPatchQuery,
  deskPatchReasonLine,
  deskWifiCaption,
  internetAccessFromOsm,
  isDeskEligible,
  laptopFromOsm,
  parseNearModeParam,
  rankDeskNearMe,
  resolveNearMode,
  shouldSwitchNearMode,
  wifiFromOsm,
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

describe("resolveNearMode", () => {
  it("defaults to pint when nothing is set", () => {
    expect(resolveNearMode(null, null)).toBe("pint");
    expect(resolveNearMode("", "")).toBe("pint");
  });

  it("honours an explicit query param over a remembered mode", () => {
    expect(resolveNearMode("desk", "pint")).toBe("desk");
    expect(resolveNearMode("pint", "desk")).toBe("pint");
  });

  it("uses the remembered mode only when the param is absent", () => {
    expect(resolveNearMode(null, "desk")).toBe("desk");
    expect(resolveNearMode("garbage", "desk")).toBe("desk");
  });

  it("parses only the closed mode set from the query", () => {
    expect(parseNearModeParam("desk")).toBe("desk");
    expect(parseNearModeParam("pint")).toBe("pint");
    expect(parseNearModeParam("DESK")).toBe(null);
    expect(parseNearModeParam("work")).toBe(null);
  });

  it("refuses to call a tap on the live mode a switch", () => {
    expect(shouldSwitchNearMode("pint", "desk")).toBe(true);
    expect(shouldSwitchNearMode("desk", "pint")).toBe(true);
    expect(shouldSwitchNearMode("pint", "pint")).toBe(false);
    expect(shouldSwitchNearMode("desk", "desk")).toBe(false);
  });
});

describe("deskPatchQuery", () => {
  it("carries the desk mode itself rather than trusting the live URL", () => {
    const params = new URLSearchParams(deskPatchQuery("", "soho"));
    expect(params.get("mode")).toBe("desk");
    expect(params.get("patch")).toBe("soho");
  });

  it("keeps the rest of the query and replaces a stale patch", () => {
    const params = new URLSearchParams(deskPatchQuery("?patch=camden&src=poster", "soho"));
    expect(params.get("patch")).toBe("soho");
    expect(params.get("src")).toBe("poster");
    expect(params.getAll("patch")).toEqual(["soho"]);
  });

  it("overwrites a pint mode left in the URL by a switch still in flight", () => {
    const params = new URLSearchParams(deskPatchQuery("?mode=pint", "soho"));
    expect(params.getAll("mode")).toEqual(["desk"]);
  });
});

describe("deskPatchReasonLine", () => {
  it("explains a fallback area and stays silent about a chosen one", () => {
    expect(deskPatchReasonLine("Camden", "denied")).toBe("Location's off, so here's Camden.");
    expect(deskPatchReasonLine("Camden", "unavailable")).toBe(
      "No location on this device, so here's Camden.",
    );
    expect(deskPatchReasonLine("Camden", null)).toBeNull();
    expect(deskPatchReasonLine(null, "denied")).toBeNull();
    expect(deskPatchReasonLine("  ", "denied")).toBeNull();
  });
});

describe("desk amenity parsing", () => {
  it("counts only an explicit WLAN tag as listed Wi-Fi", () => {
    expect(wifiFromOsm("yes")).toBe("unknown");
    expect(wifiFromOsm("wlan")).toBe("yes");
    expect(wifiFromOsm("wired")).toBe("unknown");
    expect(wifiFromOsm("terminal")).toBe("unknown");
    expect(wifiFromOsm("wlan;terminal")).toBe("yes");
    expect(wifiFromOsm("no")).toBe("no");
    expect(wifiFromOsm(null)).toBe("unknown");
    expect(wifiFromOsm("customers")).toBe("unknown");
    expect(wifiFromOsm("")).toBe("unknown");
    expect(internetAccessFromOsm("yes")).toEqual(["internet"]);
    expect(internetAccessFromOsm("wired;terminal")).toEqual(["wired", "terminal"]);
    expect(internetAccessFromOsm("wlan;terminal")).toEqual(["wlan", "terminal"]);
  });

  it("reads laptop tags as allowed or not known, never a guessed no", () => {
    expect(laptopFromOsm("yes", null)).toBe("allowed");
    expect(laptopFromOsm(null, "yes")).toBe("allowed");
    expect(laptopFromOsm("no", null)).toBe("unknown");
    expect(laptopFromOsm(null, null)).toBe("unknown");
  });

  it("admits desk kinds and wifi pubs, and refuses a pub with no wifi tag", () => {
    expect(DESK_MODE_KINDS).toEqual(["cafe", "coworking", "library", "hotel_lounge"]);
    expect(isDeskEligible({ kind: "cafe", wifi: "unknown" })).toBe(true);
    expect(isDeskEligible({ kind: "coworking", wifi: "unknown" })).toBe(true);
    expect(isDeskEligible({ kind: "library", wifi: "unknown" })).toBe(true);
    expect(isDeskEligible({ kind: "hotel_lounge", wifi: "unknown" })).toBe(true);
    expect(isDeskEligible({ kind: "pub", wifi: "yes" })).toBe(true);
    expect(isDeskEligible({ kind: "pub", wifi: "no" })).toBe(false);
    expect(isDeskEligible({ kind: "pub", wifi: "unknown" })).toBe(false);
    expect(isDeskEligible({ kind: "bar", wifi: "yes" })).toBe(false);
  });
});

describe("parseOsmOpeningHours", () => {
  it("parses 24/7 as every day open", () => {
    const hours = parseOsmOpeningHours("24/7");
    expect(hours).not.toBeNull();
    expect(evaluateOpenState({
      now: new Date("2026-08-16T12:00:00.000Z"),
      timeZone: "Europe/London",
      openingHours: hours ?? undefined,
    })).toBe(true);
  });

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

  it("parses comma-separated day rules", () => {
    const hours = parseOsmOpeningHours("Mo-Fr 08:00-17:00, Sa 08:30-17:00, Su 10:00-16:00");
    expect(hours?.[0]?.[0]).toEqual({ opens: "10:00", closes: "16:00" });
    expect(hours?.[6]?.[0]).toEqual({ opens: "08:30", closes: "17:00" });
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

  it("ranks a weekday-only desk below one that is open, on a Sunday", () => {
    const weekdayOnly = parseOsmOpeningHours("Mo-Fr 08:00-17:00");
    const everyDay = parseOsmOpeningHours("24/7");
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("shut", "cafe", 0.001, 0, {
        name: "Weekday Only",
        wifi: "yes",
        openingHours: weekdayOnly,
      }),
      desk("open", "cafe", 0.001, 0.0001, {
        name: "Open Today",
        wifi: "yes",
        openingHours: everyDay,
      }),
    ], { now: new Date("2026-08-16T12:00:00.000Z"), observedAt: "2026-08-16" });
    expect(answer.cards.map((card) => card.name)).toEqual(["Open Today", "Weekday Only"]);
    expect(answer.cards[1]?.openNow).toBe(false);
  });

  it("treats an unreadable string as unknown rather than inventing a window", () => {
    expect(parseOsmOpeningHours("open until late")).toBeNull();
    expect(parseOsmOpeningHours("")).toBeNull();
    expect(parseOsmOpeningHours(null)).toBeNull();
  });
});

describe("rankDeskNearMe", () => {
  it("filters the chosen work-spot type before radius widening and the answer cap", () => {
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("near-cafe-1", "cafe", 0.001, 0, { name: "Cafe One", wifi: "yes" }),
      desk("near-cafe-2", "cafe", 0.0011, 0, { name: "Cafe Two", wifi: "yes" }),
      desk("near-cafe-3", "cafe", 0.0012, 0, { name: "Cafe Three", wifi: "yes" }),
      desk("near-cafe-4", "cafe", 0.0013, 0, { name: "Cafe Four", wifi: "yes" }),
      desk("near-cafe-5", "cafe", 0.0014, 0, { name: "Cafe Five", wifi: "yes" }),
      desk("near-cafe-6", "cafe", 0.0015, 0, { name: "Cafe Six", wifi: "yes" }),
      desk("far-coworking", "coworking", 0.015, 0, { name: "Coworking One" }),
      desk("further-coworking", "coworking", 0.016, 0, { name: "Coworking Two" }),
    ], { kindFilter: "coworking" });

    expect(answer.scope).toBe("widened");
    expect(answer.cards.map((card) => card.name)).toEqual(["Coworking One", "Coworking Two"]);
  });

  it("returns a thin answer when nothing eligible is in range", () => {
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("bar", "bar", 0, 0.001),
      desk("pub", "pub", 0, 0.001, { wifi: "unknown" }),
    ]);
    expect(answer.scope).toBe("none");
    expect(answer.cards).toEqual([]);
    expect(answer.hero).toBeNull();
  });

  it("puts a nearer untagged desk above a further wifi-tagged one", () => {
    // ~60 m and ~950 m from the reader.
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("far-wifi", "cafe", 0.00855, 0, {
        wifi: "yes",
        laptop: "allowed",
        name: "Far Wifi",
      }),
      desk("near-untagged", "cafe", 0.00054, 0, { name: "Near Untagged" }),
    ]);
    expect(answer.hero?.name).toBe("Near Untagged");
    expect(answer.cards.map((card) => card.name)).toEqual(["Near Untagged", "Far Wifi"]);
  });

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

  it("does not give confirmed no wifi an amenity advantage over unknown wifi", () => {
    // All venues share one distance ring. Unknown Wi-Fi is slightly closer
    // than no Wi-Fi, so distance decides when both amenity scores are zero.
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("no-wifi", "cafe", 0.001, 0.0001, { wifi: "no", name: "No Wifi" }),
      desk("unknown-wifi", "cafe", 0.001, 0, { wifi: "unknown", name: "Unknown Wifi" }),
      desk("has-wifi", "cafe", 0.001, 0.0002, { wifi: "yes", name: "Has Wifi" }),
    ]);
    expect(answer.cards.map((card) => card.name)).toEqual([
      "Has Wifi",
      "Unknown Wifi",
      "No Wifi",
    ]);
  });

  it("widens honestly when the walkable ring is thin", () => {
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("far", "library", 0.02, 0, { name: "Far Library" }),
    ]);
    expect(answer.scope).toBe("widened");
    expect(answer.hero?.name).toBe("Far Library");
    expect(answer.cards).toHaveLength(1);
  });

  it("includes a wifi pub and names it as a pub with wifi", () => {
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("spoons", "pub", 0.001, 0, { wifi: "yes", name: "The Spoons" }),
    ]);
    expect(answer.hero?.kindLabel).toBe("Pub with Wi-Fi");
    expect(answer.hero?.wifi).toBe("yes");
  });

  it("prints honest amenity and hours copy on every card", () => {
    const hours = parseOsmOpeningHours("Mo-Fr 08:00-17:00");
    const answer = rankDeskNearMe(here.lat, here.lng, [
      desk("bean", "cafe", 0.001, 0, {
        name: "Desk and Bean",
        wifi: "yes",
        laptop: "allowed",
        openingHours: hours,
        hoursRaw: "Mo-Fr 08:00-17:00",
      }),
    ], { observedAt: "2026-08-16T04:01:27.583Z" });
    const card = answer.hero;
    expect(card?.amenityLines).toEqual(["Wi-Fi listed", "Laptop use listed"]);
    expect(card?.hoursCaption).toMatch(
      /^(Open until |Open all day|Opens |Closed today|Hours unknown)/,
    );
    expect(card?.hoursRaw).toBe("Mo-Fr 08:00-17:00");
    expect(card?.source).toBe("osm");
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
    expect(deskLoadFailedLine()).toBe("Could not check work spots near here.");
    for (const line of [
      deskEmptyLine(),
      deskLoadFailedLine(),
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

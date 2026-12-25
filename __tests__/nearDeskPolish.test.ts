import { describe, expect, it } from "vitest";

import { evaluateOpenState } from "@/lib/busyness";
import {
  deskAmenityLines,
  deskHoursCaption,
  rankDeskNearMe,
  type DeskPoint,
} from "@/lib/nearDesk";
import { parseOsmOpeningHours } from "@/lib/osmOpeningHours";
import type { VenueKind } from "@/lib/venues";

const here = { lat: 51.5136, lng: -0.1365 };
const LONDON = "Europe/London";

function desk(
  id: string,
  dLat: number,
  extras: Partial<DeskPoint> = {},
): DeskPoint {
  return {
    id,
    name: extras.name ?? id,
    lat: here.lat + dLat,
    lng: here.lng,
    kind: (extras.kind ?? "cafe") as VenueKind,
    wifi: extras.wifi ?? "unknown",
    internetAccess: extras.internetAccess,
    verifiedWorkAccess: extras.verifiedWorkAccess,
    laptop: extras.laptop ?? "unknown",
    openingHours: extras.openingHours ?? null,
    hoursRaw: extras.hoursRaw ?? null,
    address: extras.address ?? "",
  };
}

describe("parseOsmOpeningHours later-rule override", () => {
  it("lets a later same-day rule replace the earlier window, not union it", () => {
    const hours = parseOsmOpeningHours("Mo-Su 08:00-22:00; Su 10:00-18:00");
    expect(hours?.[0]).toEqual([{ opens: "10:00", closes: "18:00" }]);
    expect(hours?.[1]).toEqual([{ opens: "08:00", closes: "22:00" }]);
    expect(evaluateOpenState({
      now: new Date("2026-08-16T08:30:00+01:00"),
      timeZone: LONDON,
      openingHours: hours ?? undefined,
    })).toBe(false);
    expect(evaluateOpenState({
      now: new Date("2026-08-16T11:00:00+01:00"),
      timeZone: LONDON,
      openingHours: hours ?? undefined,
    })).toBe(true);
  });

  it("leaves a shipped desk-pack pattern unknown when a day list names a public holiday", () => {
    // Reading `Su,PH off` as `Su off` would rank the desk open on a weekday
    // bank holiday that OSM states it is closed.
    expect(parseOsmOpeningHours("Mo-Th 09:00-19:00; Tu-We,Fr 09:00-17:00; Sa 09:00-13:00; Su,PH off")).toBeNull();
  });
});

describe("deskHoursCaption", () => {
  const weekdayHours = parseOsmOpeningHours("Mo-Fr 07:00-17:00");
  const everyDay = parseOsmOpeningHours("Mo-Su 08:00-22:00");

  it.each([
    { raw: "Mo 22:00-02:00", at: "2026-10-27T01:00:00Z", want: "Open until 02:00" },
    { raw: "Mo 22:00-02:00; Tu 22:00-03:00", at: "2026-10-27T01:00:00Z", want: "Open until 02:00" },
    { raw: "Mo 22:00-02:00; Tu 01:00-04:00", at: "2026-10-27T01:00:00Z", want: "Open until 04:00" },
    { raw: "Mo-Fr 10:00-17:00, Tu 10:00-19:00", at: "2026-10-27T12:00:00Z", want: "Open until 19:00" },
    { raw: "Tu 10:00-12:00, Tu 11:30-14:00, Tu 14:00-18:00", at: "2026-10-27T11:00:00Z", want: "Open until 18:00" },
    { raw: "Tu 10:00-12:00, Tu 12:30-14:00", at: "2026-10-27T11:00:00Z", want: "Open until 12:00" },
  ])("names the end of the continuous opening: $raw", ({ raw, at, want }) => {
    expect(deskHoursCaption(parseOsmOpeningHours(raw), new Date(at), LONDON)).toBe(want);
  });

  it("crosses the closing minute and the next morning without hedging", () => {
    expect(deskHoursCaption(everyDay, new Date("2026-08-16T21:59:00+01:00"), LONDON)).toBe("Open until 22:00");
    expect(deskHoursCaption(everyDay, new Date("2026-08-16T22:00:00+01:00"), LONDON)).toBe("Closed today");
    expect(deskHoursCaption(weekdayHours, new Date("2026-08-16T23:30:00+01:00"), LONDON)).toBe("Closed today");
    expect(deskHoursCaption(weekdayHours, new Date("2026-08-17T00:15:00+01:00"), LONDON)).toBe("Opens 07:00");
  });
});

describe("deskAmenityLines", () => {
  it("keeps explicit WLAN separate from generic, wired and terminal access", () => {
    expect(deskAmenityLines("yes", "allowed")).toEqual(["Wi-Fi listed", "Laptop use listed"]);
    expect(deskAmenityLines("unknown", "unknown", ["internet"]))
      .toEqual(["Internet access listed, Wi-Fi not stated"]);
    expect(deskAmenityLines("unknown", "unknown", ["wired", "terminal"]))
      .toEqual(["Wired internet listed, Wi-Fi not stated", "Internet terminal listed, Wi-Fi not stated"]);
    expect(deskAmenityLines("yes", "unknown", ["wlan", "terminal"]))
      .toEqual(["Wi-Fi listed", "Internet terminal listed"]);
    expect(deskAmenityLines("no", "unknown")).toEqual(["Internet access marked no"]);
    expect(deskAmenityLines("unknown", "allowed")).toEqual(["Wi-Fi not stated", "Laptop use listed"]);
    expect(deskAmenityLines("unknown", "unknown")).toEqual(["Wi-Fi not stated"]);
  });
});

describe("desk card projection", () => {
  it("reads one clock for the open-now key and the hours line", () => {
    const hours = parseOsmOpeningHours("Mo-Fr 09:00-22:00");
    // Friday 19:30 in New York is Saturday 00:30 in London.
    const now = new Date("2026-08-14T23:30:00Z");
    const viewerZone = rankDeskNearMe(here.lat, here.lng, [
      desk("bean", 0.001, { name: "Desk and Bean", wifi: "yes", openingHours: hours }),
    ], { now, observedAt: "2026-08-14", timeZone: "America/New_York" }).hero;
    expect(viewerZone?.openNow).toBe(true);
    expect(viewerZone?.hoursCaption).toBe("Open until 22:00");

    const london = rankDeskNearMe(here.lat, here.lng, [
      desk("bean", 0.001, { name: "Desk and Bean", wifi: "yes", openingHours: hours }),
    ], { now, observedAt: "2026-08-14" }).hero;
    expect(london?.openNow).toBe(false);
    expect(london?.hoursCaption).toBe("Closed today");
  });
});

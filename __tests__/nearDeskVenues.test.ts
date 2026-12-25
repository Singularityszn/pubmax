import { describe, expect, it } from "vitest";

import {
  DESK_PACK_VERSION,
  parseDeskPack,
  type DeskPackJson,
} from "@/lib/nearDeskVenues";
import { checkWorkSession, workSpotAccessFor } from "@/lib/workSpotAccess";

function row(
  extras: Partial<{
    ref: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    kind: string;
    wifi: string;
    laptop: string;
    hours: string;
  }> = {},
): unknown[] {
  return [
    extras.ref ?? "n1",
    extras.name ?? "Desk Bean",
    extras.address ?? "Soho",
    extras.lat ?? 51.5136,
    extras.lng ?? -0.1365,
    extras.kind ?? "cafe",
    extras.wifi ?? "",
    extras.laptop ?? "",
    extras.hours ?? "",
  ];
}

function pack(venues: unknown[], extras: Partial<DeskPackJson> = {}): unknown {
  return {
    version: DESK_PACK_VERSION,
    source: "osm",
    observedAt: "2026-08-16T04:01:27.583Z",
    venues,
    ...extras,
  };
}

describe("parseDeskPack", () => {
  it("checks day-pass boundaries without inventing a covered stay or a total", () => {
    const secondHome = workSpotAccessFor("w217340531");
    expect(checkWorkSession(secondHome, "2027-07-02T16:00", "2027-07-02T18:01")).toBe("ends-after-access");
    expect(checkWorkSession(secondHome, "2027-07-02T17:00", "2027-07-03T01:00")).toBe("ends-after-access");
    expect(checkWorkSession(secondHome, "2027-07-02T16:00", "2027-07-02T18:00")).toBe("unknown");
    expect(checkWorkSession(secondHome, "", "2027-07-02T19:00")).toBe("incomplete");
    expect(checkWorkSession(secondHome, "2027-03-28T01:30", "2027-03-28T19:00")).toBe("invalid");
    expect(checkWorkSession(workSpotAccessFor("w157314591"), "2027-07-02T16:00", "2027-07-02T19:00")).toBe("unknown");
    expect(checkWorkSession(workSpotAccessFor("n252524762"), "2027-07-02T16:00", "2027-07-02T19:00")).toBe("unknown");
    expect(checkWorkSession(secondHome, "2027-07-03T16:00", "2027-07-02T19:00")).toBe("invalid");
  });
  it("joins access evidence only to the exact venue identity", () => {
    const parsed = parseDeskPack(pack([
      row({ ref: "w217340531", name: "Second Home", kind: "coworking" }),
      row({ ref: "w999", name: "Second Home", kind: "coworking" }),
    ]));
    expect(parsed.venues[0]?.verifiedWorkAccess?.some((fact) => fact.statement.includes("£25"))).toBe(true);
    expect(parsed.venues[1]?.verifiedWorkAccess ?? []).toEqual([]);
  });

  it("drops a pub Google verified as permanently closed", () => {
    const parsed = parseDeskPack(
      pack([
        row({ ref: "n1", name: "Gone Arms", kind: "pub", wifi: "wlan" }),
        row({ ref: "n2", name: "Open Arms", kind: "pub", wifi: "wlan" }),
      ]),
      new Set(["n1"]),
    );
    expect(parsed.venues.map((venue) => venue.name)).toEqual(["Open Arms"]);
  });
});

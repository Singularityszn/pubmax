import { describe, expect, it } from "vitest";

import { crewAttendanceRefusal, type CrewAttendanceDTO } from "@/lib/crewAttendance";
import { CREW_ATTENDANCE_LOADING, nextCrewAttendanceView, type CrewAttendanceView } from "@/lib/crewAttendanceView";

const ANA = "30000000-0000-4000-8000-000000000002";
const BEA = "30000000-0000-4000-8000-000000000003";
const OPENS = Date.parse("2026-11-17T00:00:00.000Z");
const CLOSES = Date.parse("2026-11-18T08:00:00.000Z");
const hostRead: CrewAttendanceDTO = {
  canAttest: true, open: true, opensAt: new Date(OPENS).toISOString(), closesAt: new Date(CLOSES).toISOString(),
  items: [
    { memberId: ANA, state: "attended", revision: 1, recordedAt: "2026-11-17T20:10:00.000Z", recordedBy: "host" },
    { memberId: BEA, state: null, revision: 0, recordedAt: null, recordedBy: null },
  ],
};
const NOW = Date.parse("2026-11-17T21:00:00.000Z");
const run = (view: CrewAttendanceView, ...events: Parameters<typeof nextCrewAttendanceView>[1][]) =>
  events.reduce(nextCrewAttendanceView, view);
const ready = run(CREW_ATTENDANCE_LOADING, { type: "loaded", data: hostRead, now: NOW });

describe("host attendance view", () => {
  it("a refusal to read during recovery clears every private row", () => {
    const recovering = run(ready, { type: "save", memberId: BEA, state: "attended" }, { type: "refused", reason: "closed" });
    expect(run(recovering, { type: "missing" })).toEqual({ status: "hidden" });
    expect(run(ready, { type: "refresh" }, { type: "missing" })).toEqual({ status: "hidden" });
  });

  it("reads the refusal reason only from the server's closed vocabulary", () => {
    expect(crewAttendanceRefusal({ code: "SOCIAL_CREW_CONFLICT", details: { reason: "closed" } })).toBe("closed");
    expect(crewAttendanceRefusal({ code: "SOCIAL_CREW_CONFLICT", details: { reason: "not_open" } })).toBe("not_open");
    expect(crewAttendanceRefusal({ code: "SOCIAL_CREW_CONFLICT", details: { reason: "stale" } })).toBe("stale");
    for (const body of [null, {}, { details: null }, { details: { reason: "late" } }, { reason: "closed" }]) {
      expect(crewAttendanceRefusal(body), JSON.stringify(body)).toBeNull();
    }
  });
});

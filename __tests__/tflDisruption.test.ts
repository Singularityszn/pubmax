import { describe, it, expect } from "vitest";

import {
  tonightWindow,
  materialDisruptionsFor,
  describeDisruption,
  disruptionForPatch,
  type RawLineStatus,
  type MaterialDisruption,
} from "@/lib/tflDisruption";
import { defined } from "@/__tests__/helpers/defined";

// Hermetic: every test drives fixtures and fixed Dates. No network, no clock —
// fetchLineStatuses (the only impure export) is deliberately left untested here,
// exactly as lib/tfl.ts keeps its fetch out of the unit surface.

// A London evening instant: 2026-07-24 (a Friday) at 20:00 BST == 19:00Z.
const FRIDAY_EVENING = new Date("2026-07-24T19:00:00Z");
// Just after midnight the same night: 2026-07-25 00:30 BST == 2026-07-24 23:30Z.
const AFTER_MIDNIGHT = new Date("2026-07-24T23:30:00Z");

function status(id: string, name: string, severity: number): RawLineStatus {
  return {
    id,
    name,
    lineStatuses: [{ statusSeverity: severity, statusSeverityDescription: name }],
  };
}

describe("tonightWindow", () => {

  it("rolls the evening back a day when now is before 02:00 (still the same night)", () => {
    const { start, end } = tonightWindow(AFTER_MIDNIGHT);
    // At 00:30 we are still inside the night that opened at 17:00 the prior day.
    expect(new Date(start).toISOString()).toBe("2026-07-24T16:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-07-25T01:00:00.000Z");
  });
});

describe("materialDisruptionsFor", () => {
  const window = tonightWindow(FRIDAY_EVENING);

  it("keeps a live suspension on a relevant line", () => {
    const found = materialDisruptionsFor(
      [status("victoria", "Victoria", 2)],
      new Set(["victoria"]),
      window,
    );
    expect(found).toEqual([
      { lineId: "victoria", lineName: "Victoria", kind: "suspended", reason: null },
    ]);
  });

  it("drops a disruption on a line NOT relevant to the patch", () => {
    const found = materialDisruptionsFor(
      [status("jubilee", "Jubilee", 2)],
      new Set(["victoria"]),
      window,
    );
    expect(found).toEqual([]);
  });

  it("keeps a planned closure only when its window is tonight", () => {
    const tonightClosure: RawLineStatus = {
      id: "northern",
      name: "Northern",
      lineStatuses: [
        {
          statusSeverity: 4,
          statusSeverityDescription: "Planned Closure",
          reason: "Northern line: Saturday closure for engineering works.",
          validityPeriods: [{ fromDate: "2026-07-24T22:30:00Z", toDate: "2026-07-25T00:45:00Z" }],
        },
      ],
    };
    const nextWeek: RawLineStatus = {
      id: "victoria",
      name: "Victoria",
      lineStatuses: [
        {
          statusSeverity: 4,
          statusSeverityDescription: "Planned Closure",
          validityPeriods: [{ fromDate: "2026-08-01T00:00:00Z", toDate: "2026-08-02T05:00:00Z" }],
        },
      ],
    };
    const found = materialDisruptionsFor(
      [tonightClosure, nextWeek],
      new Set(["northern", "victoria"]),
      window,
    );
    expect(found.map((d) => d.lineId)).toEqual(["northern"]);
    expect(defined(found[0]).kind).toBe("planned_closure");
    expect(defined(found[0]).reason).toContain("engineering works");
  });
});

describe("describeDisruption copy", () => {

  it("covers every material kind and never contains an em/en dash", () => {
    const kinds: MaterialDisruption["kind"][] = [
      "closed",
      "suspended",
      "part_suspended",
      "severe_delays",
      "planned_closure",
      "part_closure",
    ];
    for (const kind of kinds) {
      const line = describeDisruption({ lineId: "x", lineName: "Test", kind, reason: null });
      expect(line.length).toBeGreaterThan(0);
      expect(line).toMatch(/tonight/);
      expect(line).not.toMatch(/[—–]/);
    }
  });
});

describe("disruptionForPatch (end-to-end, pure)", () => {
  it("surfaces a Victoria suspension for Brixton tonight", () => {
    const result = disruptionForPatch(
      [status("victoria", "Victoria", 2)],
      "brixton",
      FRIDAY_EVENING,
    );
    expect(result).not.toBeNull();
    expect(result?.patchId).toBe("brixton");
    expect(result?.patchLabel).toBe("Brixton");
    expect(result?.lineId).toBe("victoria");
    expect(result?.line).toBe("Victoria line suspended tonight, plan the bus or the walk");
  });
});

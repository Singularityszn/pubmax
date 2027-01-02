import { describe, expect, it } from "vitest";

import {
  buildMusicResidencyRows,
  MUSIC_RESIDENCIES,
} from "../scripts/whatson/musicRefresh.mjs";
import { isValidWhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

describe("buildMusicResidencyRows", () => {
  it("keeps each source's own check date and passes the spine's guard", () => {
    const rows = buildMusicResidencyRows({ residencies: MUSIC_RESIDENCIES, from: "2027-01-02T12:00:00.000Z" });
    expect(rows).toHaveLength(MUSIC_RESIDENCIES.length);
    for (const row of rows) {
      const source = defined(MUSIC_RESIDENCIES.find((residency) => row.id === `music-${residency.id}`));
      expect(row.observedAt).toBe(`${source.source.checkedOn}T00:00:00.000Z`);
    }
    const fresh = rows.filter((row) => row.observedAt.startsWith("2027"));
    expect(fresh.length).toBeGreaterThan(0);
    for (const row of fresh) expect(isValidWhatsOnRow(row as unknown, Date.parse("2027-01-02T12:00:00.000Z"))).toBe(true);
  });

  it("does not list a date before the programme's first one", () => {
    const [row] = buildMusicResidencyRows({
      residencies: MUSIC_RESIDENCIES.filter((r) => r.id === "ivyhouse-sunday-jazz"), from: "2027-01-02T12:00:00.000Z",
    });
    expect(defined(row).startsAt).toBe("2027-01-10T16:00:00+00:00");
  });

  it("rolls over to next week after the slot's start time on the same day", () => {
    const rows = buildMusicResidencyRows({
      residencies: MUSIC_RESIDENCIES.filter((r) => r.id === "ivyhouse-sunday-jazz"),
      from: "2027-01-10T20:00:00.000Z", // Sunday evening, after 16:00
    });
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).startsAt).toBe("2027-01-17T16:00:00+00:00");
  });

  it("resolves a residency slot the right side of a DST switch", () => {
    // Friday 26 Mar 2027 is GMT. The clocks change on the 28th, before the next Monday.
    const rows = buildMusicResidencyRows({
      residencies: MUSIC_RESIDENCIES.filter((r) => r.id === "skehans-monday-jam"),
      from: "2027-03-26T10:00:00.000Z",
    });
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).startsAt).toBe("2027-03-29T20:30:00+01:00");
  });
});

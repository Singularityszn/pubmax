import { describe, expect, it } from "vitest";

import {
  buildMusicResidencyRows,
  MUSIC_RESIDENCIES,
} from "../scripts/whatson/musicRefresh.mjs";
import { isValidWhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

describe("buildMusicResidencyRows", () => {
  const observedAt = "2026-07-12T00:00:00.000Z"; // a Sunday

  it("passes isValidWhatsOnRow (the spine's own guard) for every residency", () => {
    const rows = buildMusicResidencyRows({ residencies: MUSIC_RESIDENCIES, observedAt });
    const now = Date.parse("2026-07-12T12:00:00.000Z");
    for (const row of rows) {
      expect(isValidWhatsOnRow(row as unknown, now)).toBe(true);
    }
  });

  it("rolls over to next week when observed after the slot's start time on the same day", () => {
    const rows = buildMusicResidencyRows({
      residencies: MUSIC_RESIDENCIES.filter((r) => r.id === "ivyhouse-sunday-jazz"),
      observedAt: "2026-07-12T20:00:00.000Z", // Sunday evening, after 16:00
    });
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).startsAt).toBe("2026-07-19T16:00:00+01:00");
  });

  it("resolves a residency slot the right side of a DST switch", () => {
    // Friday 27 Mar 2026 (GMT) — the next Monday, 30 Mar, falls AFTER the UK
    // clocks-forward switch on 29 Mar 2026, so the resolved slot must carry
    // the BST (+01:00) offset even though `observedAt` itself is GMT.
    const rows = buildMusicResidencyRows({
      residencies: MUSIC_RESIDENCIES.filter((r) => r.id === "skehans-monday-jam"),
      observedAt: "2026-03-27T10:00:00.000Z",
    });
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).startsAt).toBe("2026-03-30T20:30:00+01:00");
  });
});

import { describe, expect, it } from "vitest";

import {
  addBadgeEventOptIn,
} from "@/lib/badgeEventOptIn";

const eventIds = ["borough-stamp-card-2026-07", "thames-side-thursday-2026"];

describe("badge event opt-in storage", () => {
  it("adds a new opt-in without overwriting an existing opt-in timestamp", () => {
    const first = addBadgeEventOptIn(
      null,
      "borough-stamp-card-2026-07",
      "2026-07-07T12:00:00.000Z",
      eventIds,
    );
    const again = addBadgeEventOptIn(
      first.serialized,
      "borough-stamp-card-2026-07",
      "2026-07-20T12:00:00.000Z",
      eventIds,
    );

    expect(again.state.optedInAtByEventId["borough-stamp-card-2026-07"]).toBe(
      "2026-07-07T12:00:00.000Z",
    );
    expect(JSON.parse(again.serialized)).toEqual({
      "borough-stamp-card-2026-07": "2026-07-07T12:00:00.000Z",
    });
  });
});

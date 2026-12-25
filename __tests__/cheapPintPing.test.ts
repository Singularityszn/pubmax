import { describe, expect, it } from "vitest";

import {
  canSendCheapPint,
} from "@/lib/cheapPintPing";

describe("cheapPintPing policy", () => {
  const wed5pm = new Date("2026-08-19T16:00:00.000Z");
  const sat5pm = new Date("2026-08-22T16:00:00.000Z");

  it("sends once when opted in inside the window", () => {
    const pref = {
      qualified: true,
      enabled: true,
      declined: false,
      sentAt: null,
    };
    expect(canSendCheapPint(pref, wed5pm)).toBe(true);
    expect(
      canSendCheapPint({ ...pref, sentAt: "2026-08-12T16:00:00.000Z" }, wed5pm),
    ).toBe(false);
    expect(canSendCheapPint(pref, sat5pm)).toBe(false);
  });
});

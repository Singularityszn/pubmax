import { expect, test } from "vitest";
import { buildClock } from "../scripts/lib/buildClock.mjs";

test("normal builds use the current clock", () => {
  const previous = process.env.SOURCE_DATE_EPOCH;
  delete process.env.SOURCE_DATE_EPOCH;
  try {
    const before = Math.floor(Date.now() / 1000) * 1000;
    const actual = buildClock().getTime();
    const after = Math.floor(Date.now() / 1000) * 1000;
    expect(actual).toBeGreaterThanOrEqual(before);
    expect(actual).toBeLessThanOrEqual(after);
  } finally {
    if (previous !== undefined) process.env.SOURCE_DATE_EPOCH = previous;
  }
});

test("explicit build epochs are respected and invalid epochs rejected", () => {
  const previous = process.env.SOURCE_DATE_EPOCH;
  try {
    process.env.SOURCE_DATE_EPOCH = "1796392328";
    expect(buildClock().toISOString()).toBe("2026-12-04T13:52:08.000Z");
    process.env.SOURCE_DATE_EPOCH = "invalid";
    expect(() => buildClock()).toThrow(/non-negative integer/);
  } finally {
    if (previous === undefined) delete process.env.SOURCE_DATE_EPOCH;
    else process.env.SOURCE_DATE_EPOCH = previous;
  }
});

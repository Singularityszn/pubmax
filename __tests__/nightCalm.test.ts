import { describe, expect, it } from "vitest";

import {
  MIN_CALM_SAMPLE,
  aggregateNightCalm,
  type PoliceCrime,
} from "@/lib/nightCalm";

function crimes(spec: Record<string, number>): PoliceCrime[] {
  const rows: PoliceCrime[] = [];
  for (const [category, count] of Object.entries(spec)) {
    for (let i = 0; i < count; i += 1) rows.push({ category });
  }
  return rows;
}

describe("aggregateNightCalm", () => {
  it("stays silent (null band) below the minimum sample", () => {
    const result = aggregateNightCalm(crimes({ "other-theft": MIN_CALM_SAMPLE - 1 }));
    expect(result.band).toBeNull();
    expect(result.label).toBeNull();
    expect(result.calmScore).toBeNull();
    expect(result.sampleSize).toBe(MIN_CALM_SAMPLE - 1);
  });

  it("counts robbery and possession-of-weapons as night-relevant", () => {
    const result = aggregateNightCalm(
      crimes({ robbery: 20, "possession-of-weapons": 20, "other-theft": 60 }),
    );
    // 40 of 100 -> share 0.4 -> aware
    expect(result.band).toBe("aware");
  });
});

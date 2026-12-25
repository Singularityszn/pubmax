import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  COMMON_TIME_EVIDENCE,
  commonStartsDate,
  isStaleCommonDate,
  refreshCommonEvents,
  toCommonEventRow,
} from "../scripts/whatson/commonRefresh.mjs";
import { isValidWhatsOnRow } from "@/lib/whatsOn";

const TODAY = "2026-08-16";
const NOW = Date.parse("2026-08-16T10:00:00.000Z");

describe("a stated date is never a stated time", () => {
  it("carries the date and says the start time is not published", () => {
    const row = toCommonEventRow({
      url: "https://www.common-social.com/post/abc",
      parsed: { title: "Sunday roast club", placeName: "Camberwell", dateText: "20 Aug" },
      observedAt: "2026-08-16T10:00:00.000Z",
      todayLondon: TODAY,
    });
    expect(row).not.toBeNull();
    expect(row?.startsDate).toBe("2026-08-20");
    expect((row as unknown as { startsAt?: string })?.startsAt).toBeUndefined();
    expect(row?.timeEvidence).toBe(COMMON_TIME_EVIDENCE);
    expect(JSON.stringify(row)).not.toContain("20:00");
    expect(isValidWhatsOnRow(row as unknown, NOW)).toBe(true);
  });

  it("never resurrects an old post as a night a year away", () => {
    // The sitemap carries the site's whole history, so the budget reaches
    // posts from months ago. Anchoring the year on TODAY rolled every one of
    // them into next year and wrote a listing nobody scheduled.
    expect(commonStartsDate("1 Jan", "2026-08-16", "2026-01-01")).toBe("2026-01-01");
    expect(isStaleCommonDate("1 Jan", "2026-08-16", "2026-01-01")).toBe(true);
    expect(commonStartsDate("1 Mar", "2026-08-16", "2026-02-28")).toBe("2026-03-01");
    expect(isStaleCommonDate("1 Mar", "2026-08-16", "2026-02-28")).toBe(true);
    expect(
      toCommonEventRow({
        url: "https://www.common-social.com/post/january",
        parsed: { title: "New year session", placeName: "Peckham", dateText: "1 Jan" },
        observedAt: "2026-08-16T10:00:00.000Z",
        todayLondon: TODAY,
        publishedOn: "2026-01-01",
      }),
    ).toBeNull();
  });
});

describe("refreshCommonEvents", () => {
  const NOW_MS = Date.parse("2026-08-16T10:00:00.000Z");

  it("refuses its own write rather than emptying the rows it already holds", async () => {
    // fetchText throws only on a non-2xx, so a 200 that is a sitemap index, a
    // renamed post path or a challenge page parses to no posts at all. The old
    // write rewrote the file with the Common lane emptied, and the run reported
    // success.
    const dir = mkdtempSync(join(tmpdir(), "common-refresh-"));
    const outPath = join(dir, "events_london.json");
    const held = toCommonEventRow({
      url: "https://www.common-social.com/post/one",
      parsed: { title: "Held", placeName: "Camberwell", dateText: "20 Aug" },
      observedAt: "2026-08-15T10:00:00.000Z",
      todayLondon: TODAY,
    });
    const before = JSON.stringify({
      generatedAt: "2026-08-15T10:00:00.000Z",
      kind: "events",
      region: "greater-london",
      sources: [],
      rows: [held],
    });
    writeFileSync(outPath, before);

    const report = await refreshCommonEvents({
      nowMs: NOW_MS,
      fetchImpl: (async () =>
        new Response("<urlset></urlset>", { status: 200 })) as unknown as typeof fetch,
      outPath,
      gapMs: 0,
    });

    expect(report.wrote).toBe(false);
    expect(report.refused).toEqual(expect.any(String));
    expect(readFileSync(outPath, "utf8")).toBe(before);
    rmSync(dir, { recursive: true, force: true });
  });
});

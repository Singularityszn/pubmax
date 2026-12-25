import { describe, expect, it, vi } from "vitest";

import { refreshAreaNews } from "../scripts/refresh_area_news.mjs";

const NOW = Date.parse("2026-08-28T12:00:00Z");

function factContent(title: string, detail: string): string {
  return JSON.stringify({
    area: "soho",
    kind: "opening",
    title: `Golden Lion (Soho) ${title}`,
    detail: `${detail} Golden Lion (Soho) pub opened on 27 August 2026.`,
  });
}

describe("area-news refresh job", () => {
  it("publishes collected facts without searching again after the candidate limit", async () => {
    const searchFn = vi.fn()
      .mockResolvedValueOnce([
        { url: "https://catererlicensee.com/current", published_at: "2026-08-27T09:00:00Z" },
      ])
      .mockRejectedValue(new Error("provider unavailable"));
    const writeDataset = vi.fn();
    const snapshot = await refreshAreaNews({
      now: NOW,
      queries: ["first", "unneeded"],
      maxCandidates: 1,
      searchFn,
      fetchFn: vi.fn().mockResolvedValue({
        url: "https://catererlicensee.com/current",
        published_at: "2026-08-27T09:00:00Z",
        content: factContent("Current opening", "The page states this fact."),
      }),
      writeDataset,
      logger: vi.fn(),
    });

    expect(snapshot.latestObservedAt).toBe("2026-08-27");
    expect(snapshot.entries).toHaveLength(1);
    expect(writeDataset).toHaveBeenCalledWith(snapshot);
    expect(searchFn).toHaveBeenCalledOnce();
  });

  it("asks only for pages of a registered publisher and drops a page that led elsewhere", async () => {
    const fetchFn = vi.fn(async (url: string) => ({
      url: url.endsWith("moved") ? "https://news.example/moved" : url,
      published_at: "2026-08-27T09:00:00Z",
      content: factContent("Current opening", "The page states this fact."),
    }));
    const snapshot = await refreshAreaNews({
      now: NOW,
      queries: ["one"],
      knownAreas: new Set(["soho"]),
      searchFn: vi.fn().mockResolvedValue([
        { url: "https://news.example/current" },
        { url: "https://catererlicensee.com.news.example/current" },
        { url: "https://catererlicensee.com/wp-admin/post.php" },
        { url: "http://catererlicensee.com/current" },
        { url: "https://catererlicensee.com/moved" },
        { url: "https://catererlicensee.com/current" },
      ]),
      fetchFn,
      writeDataset: vi.fn(),
      logger: vi.fn(),
    });

    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      "https://catererlicensee.com/moved",
      "https://catererlicensee.com/current",
    ]);
    expect(snapshot.entries.map((entry) => entry.sourceUrl)).toEqual(["https://catererlicensee.com/current"]);
  });
});

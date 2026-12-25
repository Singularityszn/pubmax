import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CRAWL_CELEBRATION_KEY,
  CRAWL_PROGRESS_KEY,
  completedCrawlCount,
  creditCrawlQuest,
  crawlQuestChips,
  placeQuestEventChips,
  hasCelebrationBeenShown,
  isComplete,
  markCelebrationShown,
  markStopVisited,
  readCrawl,
  readProgress,
  shouldCelebrateCompletion,
  startCrawl,
} from "@/lib/crawlCompletion";

type WindowLike = { localStorage: Storage };

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function makeThrowingStorage(): Storage {
  const boom = () => {
    throw new Error("SecurityError: storage disabled");
  };
  return {
    length: 0,
    clear: boom,
    getItem: boom,
    key: boom,
    removeItem: boom,
    setItem: boom,
  } as unknown as Storage;
}

function installWindow(storage: Storage): void {
  (globalThis as { window?: WindowLike }).window = { localStorage: storage };
}

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

beforeEach(() => {
  clearWindow();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-07-08T20:00:00.000Z"));
});

afterEach(() => {
  clearWindow();
  vi.useRealTimers();
});

describe("startCrawl / markStopVisited / isComplete", () => {
  it("starts a crawl, tracks visits, and completes when all stops are visited", () => {
    const storage = makeMemoryStorage();
    const started = startCrawl("southbank", ["v1", "v2", "v3"], storage);
    expect(started).toMatchObject({
      stopIds: ["v1", "v2", "v3"],
      visited: [],
      startedAt: "2026-07-08T20:00:00.000Z",
    });
    expect(isComplete(started)).toBe(false);

    markStopVisited("southbank", "v1", storage);
    markStopVisited("southbank", "v2", storage);
    expect(isComplete(readCrawl("southbank", storage))).toBe(false);

    const done = markStopVisited("southbank", "v3", storage);
    expect(isComplete(done)).toBe(true);
    expect(done?.completedAt).toBe("2026-07-08T20:00:00.000Z");
    expect(completedCrawlCount(storage)).toBe(1);
  });
});

describe("storage seam", () => {
  it("reads from window.localStorage when no storage arg is passed", () => {
    const storage = makeMemoryStorage();
    installWindow(storage);
    startCrawl("windowed", ["p1", "p2"]);
    expect(readProgress().crawls.windowed?.stopIds).toEqual(["p1", "p2"]);
    expect(storage.getItem(CRAWL_PROGRESS_KEY)).toContain("windowed");
  });

  it("fail-softs when storage throws or window is missing", () => {
    expect(readProgress(null)).toEqual({ crawls: {} });
    // No storage → still returns the in-memory entry (write is a no-op).
    expect(startCrawl("x", ["a"], null)).toMatchObject({ stopIds: ["a"], visited: [] });
    expect(startCrawl("y", ["a"], makeThrowingStorage())).toMatchObject({
      stopIds: ["a"],
    });
    // No window → default storage resolves to null.
    expect(readProgress()).toEqual({ crawls: {} });
  });
});

describe("Wave G2 celebration eligibility + one-shot flag", () => {
  it("becomes eligible on the transition to complete, then one-shot after claim", () => {
    const storage = makeMemoryStorage();
    startCrawl("river", ["a", "b"], storage);
    markStopVisited("river", "a", storage);
    const done = markStopVisited("river", "b", storage);
    expect(isComplete(done)).toBe(true);
    expect(shouldCelebrateCompletion("river", done, storage)).toBe(true);

    markCelebrationShown("river", storage);
    expect(hasCelebrationBeenShown("river", storage)).toBe(true);
    expect(shouldCelebrateCompletion("river", done, storage)).toBe(false);
    // Remount / second claim does not re-arm.
    markCelebrationShown("river", storage);
    expect(shouldCelebrateCompletion("river", done, storage)).toBe(false);
    expect(storage.getItem(CRAWL_CELEBRATION_KEY)).toContain("river");
  });

  it("crawlQuestChips uses the next milestone so target !== current", () => {
    const storage = makeMemoryStorage();
    creditCrawlQuest("a", undefined, storage);
    expect(crawlQuestChips(storage)[0]).toMatchObject({ current: 1, target: 3 });
    creditCrawlQuest("b", undefined, storage);
    creditCrawlQuest("c", undefined, storage);
    expect(crawlQuestChips(storage)[0]).toMatchObject({ current: 3, target: 5 });
  });

  it("placeQuestEventChips counts breadth quests inside a weekly window (Wave H3)", () => {
    const storage = makeMemoryStorage();
    const now = Date.parse("2026-07-09T18:00:00.000Z");
    creditCrawlQuest(
      "riverside-heritage",
      { placeStoryBandId: "thames-industrial", nowIso: "2026-07-08T12:00:00.000Z" },
      storage,
    );
    creditCrawlQuest(
      "bankside-riverside",
      { placeStoryBandId: "river-history", nowIso: "2026-07-09T10:00:00.000Z" },
      storage,
    );
    // Outside the week — must not count.
    creditCrawlQuest(
      "old-crawl",
      { placeStoryBandId: "markets-theatre", nowIso: "2026-06-01T12:00:00.000Z" },
      storage,
    );
    const chips = placeQuestEventChips(now, storage);
    const crawlWeek = chips.find((c) => c.id === "quest-crawl-week");
    const storiesWeek = chips.find((c) => c.id === "quest-stories-week");
    expect(crawlWeek).toMatchObject({ current: 1, target: 1, windowLabel: "this week" });
    expect(storiesWeek).toMatchObject({ current: 2, target: 2, windowLabel: "this week" });
  });
});

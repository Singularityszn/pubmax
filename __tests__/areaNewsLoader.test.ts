import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readFile = vi.hoisted(() => vi.fn());

vi.mock("node:fs/promises", () => ({ readFile }));

import { __resetAreaNewsCache, loadAreaNews } from "@/lib/areaNews.server";

const VALID_ENTRY = {
  id: "area-news-valid",
  area: "soho",
  kind: "opening",
  title: "Golden Lion (Soho) opens in Soho",
  detail: "Golden Lion (Soho) pub opened in Soho on 27 August 2026.",
  sourceUrl: "https://example.com/article",
  sourceName: "example.com",
  observedAt: "2026-08-27",
};

const EXPIRING_ENTRY = {
  ...VALID_ENTRY,
  id: "area-news-expiring",
  detail: "Golden Lion (Soho) pub opened in Soho on 11 September 2026.",
  observedAt: "2026-09-15",
};

function dataset(entries: unknown[]) {
  return JSON.stringify({ version: 1, generatedAt: "2026-10-01T00:00:00Z", entries });
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-08-28T12:00:00Z") });
  __resetAreaNewsCache();
  readFile.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("area-news dataset loader", () => {
  it("rejects a current row that fails extraction rules", async () => {
    readFile.mockResolvedValue(JSON.stringify({
      version: 1,
      generatedAt: "2026-08-28T00:00:00Z",
      entries: [{
        ...VALID_ENTRY,
        title: "John Smith said the pub opened in Soho",
        detail: "John Smith said the pub opened in Soho on 27 August 2026.",
      }],
    }));

    await expect(loadAreaNews()).resolves.toMatchObject({ status: "unavailable" });
  });

  it("reprojects cached entries when an event expires", async () => {
    vi.setSystemTime(Date.parse("2026-10-02T12:00:00Z"));
    readFile.mockResolvedValue(dataset([EXPIRING_ENTRY]));

    await expect(loadAreaNews()).resolves.toMatchObject({ status: "ready", entries: [EXPIRING_ENTRY] });
    vi.setSystemTime(Date.parse("2026-10-03T12:00:00Z"));
    await expect(loadAreaNews()).resolves.toMatchObject({ status: "ready", entries: [] });
    expect(readFile).toHaveBeenCalledTimes(1);
  });
});

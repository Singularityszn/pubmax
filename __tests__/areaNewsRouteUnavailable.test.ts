import { describe, expect, it, vi } from "vitest";

const loadAreaNews = vi.hoisted(() => vi.fn());

vi.mock("@/lib/areaNews.server", () => ({ loadAreaNews }));

import { GET } from "@/app/api/area-news/route";

describe("GET /api/area-news unavailable response", () => {
  it("reports an overdue source instead of a successful empty result", async () => {
    loadAreaNews.mockResolvedValue({ status: "stale", entries: [] });
    const response = await GET(new Request("https://x/api/area-news?area=soho"));
    expect(await response.json()).toEqual({ status: "stale", entries: [] });
  });
});

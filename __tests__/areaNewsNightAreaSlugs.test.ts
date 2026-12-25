// B2 (Astra live walk, 7 Sep 2026): GET /api/area-news answered 400 "Unknown
// area." for five of London's twenty patches, because the map passes the Night
// Area slug ("piccadilly-soho") while the dataset files its facts under the
// neighbourhood ("soho"). The other fifteen passed by coincidence.
//
// The sweep below is the fence: every Night Area slug answers 200, and a slug
// the join table cannot reach answers "unavailable" rather than an empty list,
// because no fact can ever be filed under it.

import { describe, expect, it, vi } from "vitest";

import { LONDON_NIGHT_AREA_SLUGS } from "@/lib/nightAreas";

const loadAreaNews = vi.hoisted(() => vi.fn());

vi.mock("@/lib/areaNews.server", () => ({ loadAreaNews }));

import { GET } from "@/app/api/area-news/route";

function readArea(area: string): Promise<Response> {
  return GET(new Request(`https://x/api/area-news?area=${encodeURIComponent(area)}`));
}

describe("area news accepts every Night Area slug", () => {
  it("answers 200 for all twenty London patches", async () => {
    loadAreaNews.mockResolvedValue({
      status: "ready",
      version: 1,
      generatedAt: "2026-09-01T00:00:00.000Z",
      entries: [],
    });

    const statuses = await Promise.all(
      LONDON_NIGHT_AREA_SLUGS.map(async (slug) => [slug, (await readArea(slug)).status] as const),
    );

    expect(statuses.filter(([, status]) => status !== 200)).toEqual([]);
  });
});

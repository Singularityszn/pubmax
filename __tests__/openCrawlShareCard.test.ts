import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/og", () => ({
  ImageResponse: class extends Response {
    constructor(element: ReactElement, options?: ResponseInit) {
      super(renderToStaticMarkup(element), options);
    }
  },
}));

vi.mock("@/lib/openCrawlShareCard.server", () => ({ loadOpenCrawlShareCard: vi.fn() }));
vi.mock("@/components/social/PublicCrewRouteClient", () => ({ default: () => null }));

import Image from "@/app/social/crews/[crewId]/opengraph-image";
import { generateMetadata } from "@/app/social/crews/[crewId]/page";
import { loadOpenCrawlShareCard } from "@/lib/openCrawlShareCard.server";
import {
  openCrawlShareDescription,
  type OpenCrawlShareCard,
} from "@/lib/openCrawlShareCard";

const CARD: OpenCrawlShareCard = {
  crewId: "50000000-0000-4000-8000-000000000001",
  title: "Thursday in Soho",
  hostHandle: "scouthost",
  // 19:00 London time on Thu 12 Nov 2026 (GMT).
  startsAt: "2026-11-12T19:00:00.000Z",
  meetingPubName: "The Blue Posts",
  area: { name: "Piccadilly & Soho", relation: "inside" },
  placesLeft: 5,
  spendBand: { minGbp: 4.5, maxGbp: 6.2, observedOn: "2026-11-03", sourceKind: "listed" },
};

describe("open crawl link preview words", () => {
  it("drops a fact it does not have rather than guessing", () => {
    expect(
      openCrawlShareDescription({ ...CARD, area: null, placesLeft: null, spendBand: null }),
    ).toBe("Thu 12 Nov, 19:00. Meet at The Blue Posts.");
    expect(
      openCrawlShareDescription({ ...CARD, meetingPubClosure: "Permanently closed", area: null, placesLeft: null, spendBand: null }),
    ).toBe("Thu 12 Nov, 19:00. The Blue Posts is permanently closed.");
  });
});

describe("open crawl share image text", () => {
  it("prevents caching a public card and the poster after the crew becomes private", async () => {
    vi.mocked(loadOpenCrawlShareCard)
      .mockResolvedValueOnce({
        ok: true,
        card: CARD,
        meetingPoint: { kind: "venue", name: CARD.meetingPubName, lat: 51.51, lng: -0.13 },
        stillTrue: null,
        meetingVenueId: "venue-1blueposts",
        singleStopVenueId: null,
      })
      .mockResolvedValueOnce({ ok: false, reason: "missing" });

    const card = await Image({ params: Promise.resolve({ crewId: CARD.crewId }) });
    expect(card.headers.get("cache-control")).toBe("private, no-store");
    expect(await card.text()).toContain(CARD.title);

    const poster = await Image({ params: Promise.resolve({ crewId: CARD.crewId }) });
    expect(poster.headers.get("cache-control")).toBe("private, no-store");
    expect(await poster.text()).not.toContain(CARD.title);
  });

  it("dates the band in page, Open Graph and Twitter descriptions", async () => {
    vi.mocked(loadOpenCrawlShareCard).mockResolvedValue({
      ok: true,
      card: CARD,
      meetingPoint: { kind: "venue", name: CARD.meetingPubName, lat: 51.51, lng: -0.13 },
      stillTrue: null,
      meetingVenueId: "venue-1blueposts",
      singleStopVenueId: null,
    });
    const metadata = await generateMetadata({
      params: Promise.resolve({ crewId: CARD.crewId }),
      searchParams: Promise.resolve({}),
    });
    for (const description of [metadata.description, metadata.openGraph?.description, metadata.twitter?.description]) {
      expect(description).toContain("£4.50–£6.20 per pint");
      expect(description).not.toMatch(/seen|3 Nov 2026|2026-11-03/);
    }
  });
});

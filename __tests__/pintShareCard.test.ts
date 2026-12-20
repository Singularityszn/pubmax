// The pint share card and the /map document behind a "Share this pint" link
// (P2-C). The card reads the pint from the dataset, never from the link, and a
// figure is drawn only with its publisher and read day.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupVenueDetail, readPublishedPubPrice } = vi.hoisted(() => ({
  lookupVenueDetail: vi.fn(), readPublishedPubPrice: vi.fn(),
}));
vi.mock("@/lib/publishedPubPrice.server", () => ({ readPublishedPubPrice }));

vi.mock("@/lib/venueDetailIndex", () => ({
  lookupVenueDetail,
  isVenueDetailId: (id: string) => /^venue-[a-z0-9-]+$/.test(id),
}));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});

import { GET } from "@/app/api/pint-card/route";
import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import { __resetPintDrops } from "@/lib/pintDrops";
import { pintShareMetadata } from "@/lib/pintShare";
import { resolvePintShare } from "@/lib/pintShare.server";

const READ = "2026-10-02T10:00:00.000Z";

function pub(overrides: Record<string, unknown> = {}) {
  return {
    id: "venue-crosse-keys",
    name: "The Crosse Keys",
    locality: "City of London",
    primaryBorough: "City of London",
    cheapestPrice: 2.99,
    prices: [
      {
        app_price_id: "p1",
        pint_name: "Lager",
        price_gbp: 2.99,
        pub_url: "https://www.pint-prices.com/pub/crosse-keys",
        scraped_at_values: READ,
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  lookupVenueDetail.mockReset();
  readPublishedPubPrice.mockReset();
  __resetPintDrops();
});

describe("resolvePintShare", () => {
  it.each([
    ["pint", "The pub", READ, true],
    ["half pint", "The pub", READ, false],
    ["pint", "", READ, false],
    ["pint", "The pub", "", false],
  ] as const)("checks a city's listed %s, publisher %s and date %s", async (servingSize, publisher, observedAt, eligible) => {
    const venue = { ...pub(), id: "venue-mcr-example", name: "Arms", locality: "Manchester",
      cheapestPrice: null, cheapestPint: null, prices: [], sourcedPrice: null };
    lookupVenueDetail.mockResolvedValueOnce({ status: "found", venue });
    const publishedPrice = ledgerPublishedPrice(venue, {
      listed: { priceGbp: 4.3, drinkLabel: "Lager", sourceUrl: "https://example.org/menu", servingSize, publisher, observedAt },
    });
    readPublishedPubPrice.mockResolvedValueOnce({ priceVenue: venue, publishedPrice });
    const result = await resolvePintShare(venue.id);
    expect(result.venue?.id).toBe(venue.id);
    if (eligible) expect(result.share).toMatchObject({ priceGbp: 4.3, publisher, readDay: "2 Oct 2026" });
    else expect(result.share).toBeNull();
  });

  it("reads the figure, its publisher and its day from the dataset", async () => {
    lookupVenueDetail.mockResolvedValue({ status: "found", venue: pub() });
    const { venue, share } = await resolvePintShare("venue-crosse-keys");
    expect(venue).toEqual({ id: "venue-crosse-keys", name: "The Crosse Keys", area: "City of London" });
    expect(share).toEqual({
      venueId: "venue-crosse-keys",
      name: "The Crosse Keys",
      area: "City of London",
      priceGbp: 2.99,
      publisher: "Pint Prices",
      readDay: "2 Oct 2026",
    });
  });

  it("keeps the pub but drops the figure when its row records no read", async () => {
    lookupVenueDetail.mockResolvedValue({
      status: "found",
      venue: pub({ prices: [{ price_gbp: 2.99, pub_url: "https://www.pint-prices.com/pub/x" }] }),
    });
    const { venue, share } = await resolvePintShare("venue-crosse-keys");
    expect(venue?.name).toBe("The Crosse Keys");
    expect(share).toBeNull();
  });

  it("answers nothing for an unknown, malformed or unreadable id", async () => {
    lookupVenueDetail.mockResolvedValueOnce({ status: "missing" });
    expect(await resolvePintShare("venue-gone")).toEqual({ venue: null, share: null });
    expect(await resolvePintShare("../../etc")).toEqual({ venue: null, share: null });
    lookupVenueDetail.mockRejectedValueOnce(new Error("disk"));
    expect(await resolvePintShare("venue-crosse-keys")).toEqual({ venue: null, share: null });
  });
});

describe("pintShareMetadata", () => {
  it("previews the pub's own card and reads nothing to say so", () => {
    const metadata = pintShareMetadata("venue-crosse-keys");
    expect(lookupVenueDetail).not.toHaveBeenCalled();
    expect(metadata.openGraph).toMatchObject({
      url: "/map?sel=venue-crosse-keys&card=pint",
      images: [{ url: "/api/pint-card?venue=venue-crosse-keys", width: 1200, height: 630 }],
    });
    // The words carry no figure: the card is the one place the pint is drawn.
    expect(JSON.stringify(metadata)).not.toMatch(/£\d/);
  });
});

describe("GET /api/pint-card", () => {
  function get(query: string, ip: string) {
    return GET(
      new Request(`http://localhost/api/pint-card?${query}`, {
        headers: { "x-forwarded-for": ip },
      }),
    );
  }

  it("draws a PNG for a listed pint", async () => {
    lookupVenueDetail.mockResolvedValue({ status: "found", venue: pub() });
    const response = await get("venue=venue-crosse-keys", "198.51.100.70");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toContain("s-maxage=3600");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("still draws a poster for an unknown pub or no id, never an error", async () => {
    lookupVenueDetail.mockResolvedValue({ status: "missing" });
    expect((await get("venue=venue-gone", "198.51.100.71")).status).toBe(200);
    expect((await get("", "198.51.100.71")).status).toBe(200);
  });

  it("asks the dataset for the pub and ignores any price in the query", async () => {
    lookupVenueDetail.mockResolvedValue({ status: "found", venue: pub() });
    await get("venue=venue-crosse-keys&price=0.50", "198.51.100.72");
    expect(lookupVenueDetail).toHaveBeenCalledWith("venue-crosse-keys");
  });
});

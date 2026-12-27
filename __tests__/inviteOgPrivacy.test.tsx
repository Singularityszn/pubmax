import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { PlanState } from "@/lib/plan";

const store = vi.hoisted(() => ({ resolve: vi.fn(), state: vi.fn() }));
vi.mock("@/lib/planStore", () => ({
  resolvePlanIdByInviteToken: store.resolve,
  planStateResult: store.state,
  readMemoryPlanShortlist: () => null,
}));
const reads = vi.hoisted(() => ({ venue: vi.fn(), slim: vi.fn(), rsvps: vi.fn() }));
vi.mock("@/lib/venueDetailIndex", () => ({ lookupVenueDetail: reads.venue }));
vi.mock("@/lib/venueIndex", () => ({ lookupCanonicalVenue: reads.slim }));
const covers = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: null, canEdit: false }), readPlanCoverBytes: covers.read }));
vi.mock("@/lib/planInviteRsvpStore", () => ({ rsvpStore: () => ({ summarize: reads.rsvps }) }));
vi.mock("@/lib/openCrawlInvite.server", () => ({ openCrawlCrewIdForPlan: async () => ({ ok: true, crewId: null }) }));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({ default: () => null }));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));
vi.mock("next/og", () => ({ ImageResponse: class extends Response {
  constructor(element: ReactElement) { super(renderToStaticMarkup(element)); }
} }));
import Image from "@/app/invite/[token]/opengraph-image";
import { generateMetadata } from "@/app/invite/[token]/page";

const plan: PlanState = {
  plan: { id: "plan-1", title: "Secret celebration", startTime: "2026-07-18T19:00:00.000Z", createdAt: "2026-07-15T12:00:00.000Z", routeRevision: 1, status: "ready" },
  stops: [
    { venueId: "secret-id-two", venueName: "Secret Tap", position: 1 },
    { venueId: "secret-id-one", venueName: "Hidden Arms", position: 0 },
  ],
  crew: [{ id: "member-1", name: "Private Host", status: "in", joinedAt: "2026-07-15T12:00:00.000Z", updatedAt: "2026-07-15T12:00:00.000Z" }],
  context: { nightArea: "shoreditch", daypart: "evening", partyType: "friends", groupSize: 4, budget: "standard", budgetLimitPence: null, zeroProof: false, wetherspoonsPreferred: false, atmosphere: [], foodNeeds: [], accessibility: [], transportConstraints: [] },
  actions: [], ending: null,
};

async function imageText() {
  const response = await Image({ params: Promise.resolve({ token: "valid-token" }) });
  return (await response.text()).replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
}

async function imageMarkup() {
  const response = await Image({ params: Promise.resolve({ token: "valid-token" }) });
  return response.text();
}

beforeEach(() => {
  store.resolve.mockReset().mockResolvedValue({ ok: true, planId: plan.plan.id });
  store.state.mockReset().mockResolvedValue({ ok: true, plan });
  covers.read.mockReset().mockResolvedValue({ ok: false, error: "not_found" });
  reads.venue.mockReset().mockResolvedValue({ status: "found", venue: { address: "", longitude: -0.12, latitude: 51.5 } });
  reads.slim.mockReset().mockImplementation(async (id: string) => ({ status: "found", canonicalId: id, slimVenue: {
    id, name: id, borough: "Hackney", lat: 51.5, lng: -0.12, cheapestPrice: id === "secret-id-one" ? 5 : 6.5,
    cheapestPint: "House ale", measure: "pint", priceSource: "Private price publisher",
  } }));
  reads.rsvps.mockReset().mockResolvedValue({
    counts: { going: 2, maybe: 1 },
    guests: [{ name: "Private Guest", status: "going" }],
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("invite share image privacy", () => {
  it("shows the meeting pub and per-head cost, but no crawl title or attendance", async () => {
    const output = await imageText();
    for (const secret of ["Secret celebration", "Private Host", "Private Guest", "Secret Tap", "secret-id-one", "secret-id-two", "Private price publisher"]) expect(output).not.toContain(secret);
    expect(output).toContain("Hidden Arms");
    expect(output).toContain("£11.50 a head");
    expect(output).not.toContain("Going");
  });

  it("shows the cover authorized by the invite token", async () => {
    const jpeg = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#f05" },
    }).jpeg().toBuffer();
    covers.read.mockResolvedValue({ ok: true, bytes: jpeg });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const markup = await imageMarkup();
    expect(markup).toContain("data:image/jpeg;base64,");
    expect(markup).not.toContain("Photo: pub website");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the proxied first-stop photo with a credit when no host cover exists", async () => {
    const webp = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#f05" },
    }).webp().toBuffer();
    reads.venue.mockImplementation(async (id: string) => ({ status: "found", venue: {
      address: "", longitude: -0.12, latitude: 51.5,
      cheapestPrice: id === "secret-id-one" ? 5 : 6.5,
      cheapestPint: "House ale",
      imageUrl: id === "secret-id-one" ? "https://images.nicholsonspubs.co.uk/hidden-arms.jpg" : "",
      prices: [{ price_gbp: 5, pint_name: "House ale", source: "Private price publisher" }],
    } }));
    const fetchMock = vi.fn().mockResolvedValue(new Response(webp, { headers: { "content-type": "image/webp" } }));
    vi.stubGlobal("fetch", fetchMock);

    const markup = await imageMarkup();
    const firstFetchCall = fetchMock.mock.calls[0];
    expect(firstFetchCall).toBeDefined();
    const requestedUrl = new URL(String(firstFetchCall?.[0]));
    expect(requestedUrl.pathname).toBe("/api/image-proxy");
    expect(requestedUrl.searchParams.get("w")).toBe("640");
    expect(requestedUrl.searchParams.get("src")).toBe("https://images.nicholsonspubs.co.uk/hidden-arms.jpg");
    expect(markup).toContain("data:image/jpeg;base64,");
    expect(markup).toContain("Photo: pub website");
  });

  it.each([
    ["not found", () => new Response(null, { status: 404 })],
    ["server error", () => new Response(null, { status: 503 })],
    ["unsupported AVIF", () => new Response(Buffer.from([1, 2, 3]), { headers: { "content-type": "image/avif" } })],
    ["invalid WebP", () => new Response(Buffer.from([1, 2, 3]), { headers: { "content-type": "image/webp" } })],
  ])("uses beer artwork without a credit after a %s photo response", async (_name, response) => {
    reads.venue.mockImplementation(async (id: string) => ({ status: "found", venue: {
      address: "", longitude: -0.12, latitude: 51.5,
      cheapestPrice: id === "secret-id-one" ? 5 : 6.5,
      cheapestPint: "House ale",
      imageUrl: id === "secret-id-one" ? "https://images.nicholsonspubs.co.uk/hidden-arms.jpg" : "",
      prices: [{ price_gbp: 5, pint_name: "House ale", source: "Private price publisher" }],
    } }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));

    const markup = await imageMarkup();
    expect(markup).toContain("data:image/svg+xml;base64,");
    expect(markup).not.toContain("Photo: pub website");
  });

  it("withholds unknown prices", async () => {
    store.state.mockResolvedValue({ ok: true, plan: { ...plan, context: null, plan: { ...plan.plan, startTime: "invalid" } } });
    reads.slim.mockResolvedValueOnce({ status: "unknown", canonicalId: "secret-id-one" });
    const output = await imageText();
    expect(output).toContain("Hidden Arms");
    expect(output).not.toContain("Secret celebration");
    expect(output).not.toContain("£");
  });

  it.each(["invalid token", "store error", "unsupported plan"])('shows the generic poster for %s', async (reason) => {
    if (reason === "invalid token") store.resolve.mockResolvedValue({ ok: false });
    if (reason === "store error") store.state.mockRejectedValue(new Error("unavailable"));
    if (reason === "unsupported plan") store.state.mockResolvedValue({ ok: false });
    const output = await imageText();
    expect(output).toContain("You’re invited");
    expect(output).not.toContain("Shoreditch");
    expect(output).not.toContain("Hidden Arms");
  });
});

describe("invite link metadata privacy", () => {
  it("retires the pub, time and cover when the host calls off the night", async () => {
    store.state.mockResolvedValue({ ok: true, plan: { ...plan, plan: { ...plan.plan, status: "abandoned" } } });
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "valid-token" }) });
    expect(metadata.title).toBe("This plan was cancelled");
    expect(await imageText()).toContain("This plan was cancelled");
    expect(reads.venue).not.toHaveBeenCalled();
    expect(covers.read).not.toHaveBeenCalled();
  });

  it("counts the same stops as the cost without naming a skipped closed pub", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T19:15:00Z"), toFake: ["Date"] });
    try {
      const stops = [
        { venueId: "venue-1fabngq", venueName: "Closed Pub", position: 0 },
        { venueId: "secret-id-one", venueName: "Hidden Arms", position: 1 },
      ];
      const state = { ...plan, plan: { ...plan.plan, startTime: "2026-12-21T19:00:00Z", status: "active" }, stops };
      store.state.mockResolvedValue({ ok: true, plan: state });
      const params = Promise.resolve({ token: "valid-token" });
      const upcoming = await generateMetadata({ params });
      expect(upcoming.description).toBe("Mon 21 Dec, 19:00 · 1 stop · £5.00 a head");
      const actions = [{ id: "skip", type: "skipped", stopPosition: 0, ending: null, createdAt: state.plan.startTime }];
      store.state.mockResolvedValue({ ok: true, plan: { ...state, actions } });
      const passed = await generateMetadata({ params });
      expect(passed.title).toBe("Hidden Arms");
      expect(passed.description).toBe("Mon 21 Dec, 19:00 · 2 stops · £11.50 a head");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the image facts in Open Graph and Twitter metadata", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "valid-token" }) });
    const preview = {
      title: "Hidden Arms",
      description: "Sat 18 Jul, 20:00 · 2 stops · £11.50 a head",
    };
    expect(metadata).toEqual({
      ...preview,
      robots: { index: false, follow: true, googleBot: { index: false, follow: true } },
      openGraph: { ...preview, type: "website", url: "/invite/valid-token" },
      twitter: { ...preview, card: "summary_large_image" },
    });
    for (const secret of ["Secret celebration", "Private Host", "Private Guest", "Secret Tap", "secret-id-one", "secret-id-two", "Private price publisher"]) {
      expect(JSON.stringify(metadata)).not.toContain(secret);
    }
  });
});

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanState } from "@/lib/plan";

const store = vi.hoisted(() => ({ resolve: vi.fn(), state: vi.fn() }));
vi.mock("@/lib/planStore", () => ({
  resolvePlanIdByInviteToken: store.resolve,
  planStateResult: store.state,
  readMemoryPlanShortlist: () => null,
}));
const reads = vi.hoisted(() => ({ venue: vi.fn(), rsvps: vi.fn() }));
vi.mock("@/lib/venueDetailIndex", () => ({ lookupVenueDetail: reads.venue }));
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

beforeEach(() => {
  store.resolve.mockReset().mockResolvedValue({ ok: true, planId: plan.plan.id });
  store.state.mockReset().mockResolvedValue({ ok: true, plan });
  reads.venue.mockReset().mockImplementation(async (id: string) => {
    const price = id === "secret-id-one" ? 5 : 6.5;
    return { status: "found", venue: {
      address: "", longitude: -0.12, latitude: 51.5,
      cheapestPrice: price, cheapestPint: "House ale",
      prices: [{ price_gbp: price, pint_name: "House ale", source: "Private price publisher" }],
    } };
  });
  reads.rsvps.mockReset().mockResolvedValue({
    counts: { going: 2, maybe: 1 },
    guests: [{ name: "Private Guest", status: "going" }],
  });
});

describe("invite share image privacy", () => {
  it("shows the meeting pub, London date and time, price range and Going count", async () => {
    const output = await imageText();
    for (const secret of ["Secret celebration", "Private Host", "Private Guest", "Secret Tap", "secret-id-one", "secret-id-two", "Private price publisher"]) expect(output).not.toContain(secret);
    for (const visible of ["Hidden Arms", "18 Jul", "20:00", "£5.00–£11.50 per person", "2 Going"]) expect(output).toContain(visible);
  });

  it("withholds unknown prices and attendance", async () => {
    store.state.mockResolvedValue({ ok: true, plan: { ...plan, context: null, plan: { ...plan.plan, startTime: "invalid" } } });
    reads.venue.mockResolvedValueOnce({ status: "absent" });
    reads.rsvps.mockRejectedValue(new Error("unavailable"));
    const output = await imageText();
    expect(output).toContain("Hidden Arms");
    expect(output).toContain("Time to be confirmed");
    expect(output).not.toContain("£");
    expect(output).not.toContain("Going");
  });

  it.each(["invalid token", "store error", "unsupported plan"])('shows the generic poster for %s', async (reason) => {
    if (reason === "invalid token") store.resolve.mockResolvedValue({ ok: false });
    if (reason === "store error") store.state.mockRejectedValue(new Error("unavailable"));
    if (reason === "unsupported plan") store.state.mockResolvedValue({ ok: false });
    const output = await imageText();
    expect(output).toContain("A pub crawl planned on PUBMAXX.");
    expect(output).not.toContain("Shoreditch");
    expect(output).not.toContain("Hidden Arms");
  });
});

describe("invite link metadata privacy", () => {
  it("uses the image facts in Open Graph and Twitter metadata", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "valid-token" }) });
    const preview = {
      title: "Hidden Arms",
      description: "Sat 18 Jul, 20:00 · £5.00–£11.50 per person (1–2 pints) · 2 Going",
    };
    expect(metadata).toEqual({
      ...preview,
      robots: { index: false, follow: true, googleBot: { index: false, follow: true } },
      referrer: "no-referrer",
      openGraph: { ...preview, type: "website", url: "/invite/valid-token" },
      twitter: { ...preview, card: "summary_large_image" },
    });
    for (const secret of ["Secret celebration", "Private Host", "Private Guest", "Secret Tap", "secret-id-one", "secret-id-two", "Private price publisher"]) {
      expect(JSON.stringify(metadata)).not.toContain(secret);
    }
  });

  it("uses safe metadata labels when the area and start time are unavailable", async () => {
    store.state.mockResolvedValue({ ok: true, plan: { ...plan, context: null, stops: [], plan: { ...plan.plan, startTime: "invalid" } } });
    reads.rsvps.mockResolvedValue({ counts: { going: 0, maybe: 0 }, guests: [] });
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "valid-token" }) });
    const preview = {
      title: "You’re invited",
      description: "Time to be confirmed · 0 Going",
    };
    expect(metadata).toMatchObject({
      ...preview,
      openGraph: preview,
      twitter: preview,
    });
  });
});

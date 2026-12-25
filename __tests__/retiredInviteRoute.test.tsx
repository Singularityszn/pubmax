import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// A plan made before the 2 October refresh can name a pub that has since left
// OpenStreetMap. Its invite keeps the stop's own name from the plan.

const reads = vi.hoisted(() => ({ rsvp: vi.fn(), resolve: vi.fn() }));

const plan = vi.hoisted(() => ({ stops: [] as Array<{ venueId: string; venueName: string; position: number }> }));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/planStore", () => ({
  readMemoryPlanShortlist: () => null,
  resolvePlanIdByInviteToken: reads.resolve,
  planStateResult: async () => ({
    ok: true,
    plan: {
      plan: { title: "Brum crawl", startTime: "2026-10-03T19:00:00.000Z" },
      crew: [{ name: "host" }],
      context: null,
      stops: plan.stops,
    },
  }),
}));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: null, canEdit: false }) }));
vi.mock("@/lib/planInviteRsvpStore", () => ({
  rsvpStore: () => ({ summarize: reads.rsvp }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({ default: ({ initialRsvp, pubs }: { initialRsvp: unknown; pubs: React.ReactNode }) => createElement("div", { "data-summary": JSON.stringify({ initialRsvp }) }, pubs) }));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import PlanInvitePage, { generateMetadata } from "@/app/invite/[token]/page";

const HARE_AND_HOUNDS = "venue-bhm-qvyo46";
const HENMAN_AND_COOPER = "venue-bhm-y7p3wr";

reads.resolve.mockResolvedValue({ ok: true, planId: "plan-1" });
reads.rsvp.mockResolvedValue({ counts: { going: 2, maybe: 1 }, guests: [] });

async function renderInvite(): Promise<string> {
  const element = await PlanInvitePage({ params: Promise.resolve({ token: "token-1" }) });
  return renderToStaticMarkup(createElement(() => element as React.ReactElement));
}

describe("an invite naming a pub that left the map", () => {
  it("still names the stop", async () => {
    plan.stops = [
      { venueId: HARE_AND_HOUNDS, venueName: "Hare & Hounds", position: 0 },
      { venueId: HENMAN_AND_COOPER, venueName: "Henman & Cooper", position: 1 },
    ];
    expect(await renderInvite()).toContain("Henman &amp; Cooper");
  });
});

describe("invite metadata", () => {
  it("keeps a crew's invite out of search results", async () => {
    plan.stops = [{ venueId: HARE_AND_HOUNDS, venueName: "Hare & Hounds", position: 0 }];
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "token-1" }) });
    expect(metadata.robots).toEqual({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true },
    });
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// A plan made before the 2 October refresh can name a pub that has since left
// OpenStreetMap. Its invite keeps the stop's own name from the plan, but the
// route is drawn only through pubs still on the map.

const reads = vi.hoisted(() => ({ rsvp: vi.fn(), reactions: vi.fn(), resolve: vi.fn(), reactionStoreFails: false }));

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
  reactionStore: () => { if (reads.reactionStoreFails) throw new Error("unavailable"); return { summarize: reads.reactions }; },
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({ default: (props: { initialRsvp: unknown; initialReactions: unknown }) => createElement("div", { "data-summary": JSON.stringify(props) }) }));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import PlanInvitePage, { generateMetadata } from "@/app/invite/[token]/page";

const HARE_AND_HOUNDS = "venue-bhm-qvyo46";
const THE_KINGS_ARMS = "venue-bhm-14zsnx7";
const HENMAN_AND_COOPER = "venue-bhm-y7p3wr";

reads.resolve.mockResolvedValue({ ok: true, planId: "plan-1" });
reads.rsvp.mockResolvedValue({ counts: { going: 2, maybe: 1 }, guests: [] });
reads.reactions.mockResolvedValue({ counts: {}, mine: [] });

async function renderInvite(): Promise<string> {
  const element = await PlanInvitePage({ params: Promise.resolve({ token: "token-1" }) });
  return renderToStaticMarkup(createElement(() => element as React.ReactElement));
}

describe("an invite naming a pub that left the map", () => {
  it("names the stop but never routes through it", async () => {
    plan.stops = [
      { venueId: HARE_AND_HOUNDS, venueName: "Hare & Hounds", position: 0 },
      { venueId: HENMAN_AND_COOPER, venueName: "Henman & Cooper", position: 1 },
    ];
    const withRetired = await renderInvite();
    expect(withRetired).toContain("Henman &amp; Cooper");
    expect(withRetired).not.toContain('class="invite__cover"');
    // One live point is no route: the retired stop contributes no coordinates.
    expect(withRetired).not.toContain("invite__thumbFrame");

    plan.stops = [
      { venueId: HARE_AND_HOUNDS, venueName: "Hare & Hounds", position: 0 },
      { venueId: THE_KINGS_ARMS, venueName: "The Kings Arms", position: 1 },
    ];
    expect(await renderInvite()).toContain("invite__thumbFrame");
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


describe("invite read failures", () => {
  it("keeps replies when reactions fail", async () => {
    reads.reactions.mockRejectedValueOnce(new Error("unavailable"));
    expect(await renderInvite()).toContain("&quot;going&quot;:2");
  });

  it("keeps replies when reaction store selection throws", async () => {
    reads.reactionStoreFails = true;
    try { expect(await renderInvite()).toContain("&quot;going&quot;:2"); } finally { reads.reactionStoreFails = false; }
  });

  it("marks replies unavailable when their read fails", async () => {
    reads.rsvp.mockRejectedValueOnce(new Error("unavailable"));
    expect(await renderInvite()).toContain("&quot;initialRsvp&quot;:null");
  });

  it("offers the map for an invalid invite", async () => {
    reads.resolve.mockResolvedValueOnce({ ok: true, planId: null });
    const output = await renderInvite();
    expect(output).toContain('href="/map"');
    expect(output).toContain("Open the map");
  });
});

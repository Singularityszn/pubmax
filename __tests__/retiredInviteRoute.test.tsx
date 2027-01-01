import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// A plan made before the 2 October refresh can name a pub that has since left
// OpenStreetMap. Its invite keeps the stop's own name from the plan.

const reads = vi.hoisted(() => ({ rsvp: vi.fn(), resolve: vi.fn(), shortlist: vi.fn() }));

const plan = vi.hoisted(() => ({ stops: [] as Array<{ venueId: string; venueName: string; position: number }> }));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/planStore", () => ({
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
vi.mock("@/lib/planShortlistStore", () => ({ readPlanShortlist: reads.shortlist }));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: null, canEdit: false }) }));
vi.mock("@/lib/planInviteRsvpStore", () => ({
  rsvpStore: () => ({ summarize: reads.rsvp }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({ default: ({ initialRsvp, pubs }: { initialRsvp: unknown; pubs: React.ReactNode }) => createElement("div", { "data-summary": JSON.stringify({ initialRsvp }) }, pubs) }));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import PlanInvitePage, { generateMetadata } from "@/app/invite/[token]/page";
import { inviteTokenPlan } from "@/lib/guestPlanExpiry.server";

const HARE_AND_HOUNDS = "venue-bhm-qvyo46";
const HENMAN_AND_COOPER = "venue-bhm-y7p3wr";

reads.resolve.mockResolvedValue({ ok: true, planId: "plan-1" });
reads.shortlist.mockResolvedValue({ status: "missing" });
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
  it("keeps a private invite out of search results", async () => {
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
  it("shows the replies it read", async () => {
    expect(await renderInvite()).toContain("&quot;going&quot;:2");
  });

  it("marks replies unavailable when their read fails", async () => {
    reads.rsvp.mockRejectedValueOnce(new Error("unavailable"));
    expect(await renderInvite()).toContain("&quot;initialRsvp&quot;:null");
  });

  it.each(["2027-01-02", "2027-01-31"])("offers the map when a guest plan for %s has closed", async (date) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-19T19:00Z"));
    const lookup = inviteTokenPlan({
      id: "plan-1",
      created_at: "2027-01-01T19:00Z",
      start_time: `${date}T19:00Z`,
      owner_user_id: null,
    });
    clock.mockRestore();
    expect(lookup.expired).toBe(true);
    reads.resolve.mockResolvedValueOnce(lookup);
    const output = await renderInvite();
    expect(output).toContain("This plan has closed");
    expect(output).toContain('href="/map"');
    expect(output).not.toContain("new link");
    expect(output).not.toContain("initialRsvp");
    reads.resolve.mockResolvedValueOnce(lookup);
    const metadata = await generateMetadata({ params: Promise.resolve({ token: "token-1" }) });
    expect(metadata.title).toBe("This plan has closed");
    expect(metadata.description).not.toContain("new link");
  });

  it("asks for a fresh link on an expired shortlist without offering a reply", async () => {
    reads.shortlist.mockResolvedValueOnce({ status: "found", inviteToken: "token-1", expired: true });
    const output = await renderInvite();
    expect(output).toContain("This invite link has expired");
    expect(output).toContain("Ask for a new link");
    expect(output).not.toContain("initialRsvp");
    expect(output).not.toContain('href="/map"');
  });

  it("offers the map for an invalid invite", async () => {
    reads.resolve.mockResolvedValueOnce({ ok: true, planId: null });
    const output = await renderInvite();
    expect(output).toContain('href="/map"');
    expect(output).toContain("Open the map");
  });
});

/** @vitest-environment jsdom */

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
const plan = vi.hoisted(() => ({ coverId: null as string | null, stops: [] as Array<{ venueId: string; venueName: string; position: number }> }));
vi.mock("@/lib/planStore", () => ({
  readMemoryPlanShortlist: () => null,
  resolvePlanIdByInviteToken: async () => ({ ok: true, planId: "plan-pint-receipt" }),
  planStateResult: async () => ({
    ok: true,
    plan: {
      plan: { id: "plan-pint-receipt", title: "A night out", startTime: "2026-10-21T19:00:00.000Z" },
      crew: [{ name: "host" }], context: null, stops: plan.stops,
    },
  }),
}));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: plan.coverId, canEdit: false }) }));
vi.mock("@/lib/planInviteRsvpStore", () => ({
  rsvpStore: () => ({ summarize: async () => ({ counts: { going: 0, maybe: 0 }, guests: [] }) }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({
  default: ({ children, pubs }: { children: (directionsBelow: boolean) => React.ReactNode; pubs: React.ReactNode }) => [children(false), pubs],
}));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import InvitePage from "@/app/invite/[token]/page";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";

describe("where to meet on the invite", () => {
  const props = { params: Promise.resolve({ token: "pint-receipt" }) };

  it("keeps the host cover ahead of the meeting pub’s own photo", async () => {
    plan.stops = [{ venueId: "venue-eltcmh", venueName: "The Blackfriar", position: 0 }];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    expect(root.querySelector('.invite__picture [data-photo-key="landing:the-black-friar"]')).not.toBeNull();
    expect(root.querySelector(".invite__picture .placePhotoCredit")?.textContent).toContain("CC BY");
    plan.coverId = "host-cover";
    try {
      root.innerHTML = renderToStaticMarkup(await InvitePage(props));
      expect(root.querySelector(".invite__picture img")?.getAttribute("src")).toBe("/api/plans/plan-pint-receipt/cover?invite=pint-receipt");
      expect(root.querySelector(".invite__picture .placePhotoCredit")).toBeNull();
    } finally {
      plan.coverId = null;
    }
  });

  it("names the first stop, its address and a way there before the guest answers", async () => {
    const read = await lookupVenueDetail("venue-16pnwmm");
    if (read.status !== "found") throw new Error("The Prospect record is unavailable");
    plan.stops = [
      { venueId: "bar-american-bar-savoy", venueName: "American Bar at The Savoy", position: 1 },
      { venueId: "venue-16pnwmm", venueName: "Prospect of Whitby", position: 0 },
    ];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    const meet = root.querySelector(".invite__meet");
    expect(meet?.textContent).toContain("Prospect of Whitby");
    expect(read.venue.address).not.toBe("");
    expect(root.querySelector(".invite__start")?.textContent).toContain("E1W");
    expect(root.querySelector(".invite__stops")?.textContent).toContain(read.venue.address);
    const directions = meet?.querySelector<HTMLAnchorElement>("a.invite__meetDirections");
    const href = new URL(directions!.href);
    expect(href.origin + href.pathname).toBe("https://www.google.com/maps/dir/");
    const [lat, lng] = href.searchParams.get("destination")!.split(",").map(Number);
    expect(Math.abs(lat! - read.venue.latitude)).toBeLessThan(0.001);
    expect(Math.abs(lng! - read.venue.longitude)).toBeLessThan(0.001);
    // The link sends the guest's position nowhere.
    expect(href.searchParams.has("origin")).toBe(false);
    const mapLink = meet?.querySelector<HTMLAnchorElement>("a.invite__meetMap");
    expect(mapLink?.getAttribute("href")).toContain("sel=venue-16pnwmm");
  });

  it("prints no address and no directions for a first stop it cannot place", async () => {
    plan.stops = [{ venueId: "venue-not-in-the-index", venueName: "The Unplaced Arms", position: 0 }];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    const meet = root.querySelector(".invite__meet");
    expect(meet?.textContent).toContain("The Unplaced Arms");
    expect(meet?.querySelector("a")).toBeNull();
    expect(meet?.querySelector(".invite__meetAddress")).toBeNull();
  });
});

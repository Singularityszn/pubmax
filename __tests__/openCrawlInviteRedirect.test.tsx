import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("server-only", () => ({}));

const OPEN_CREW = "3f2b8c1e-6a4d-4c9b-8e7f-1a2b3c4d5e6f";

const state = vi.hoisted(() => ({
  planRead: { ok: true, plan: null } as { ok: boolean; plan: null },
  crew: { ok: true, crewId: null } as { ok: true; crewId: string | null } | { ok: false },
  unlistedCrewId: null as string | null,
  crewAsks: [] as string[],
}));

vi.mock("@/lib/planStore", () => ({
  resolvePlanIdByInviteToken: async () => ({ ok: true, planId: "plan-opened" }),
  planStateResult: async () => state.planRead,
}));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: null, canEdit: false }) }));
vi.mock("@/lib/openCrawlInvite.server", () => ({
  openCrawlCrewIdForPlan: async (planId: string) => {
    state.crewAsks.push(planId);
    return state.crew;
  },
  unlistedCrawlCrewIdForPlan: async () => ({ ok: true, crewId: state.unlistedCrewId }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({ default: () => null }));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import PlanInvitePage, { generateMetadata } from "@/app/invite/[token]/page";

const params = { params: Promise.resolve({ token: "a".repeat(32) }) };

/** The redirect target Next carries on the error `redirect()` throws, or null. */
async function redirectTarget(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw error;
    return digest.split(";")[2] ?? null;
  }
}

afterEach(() => {
  state.planRead = { ok: true, plan: null };
  state.crew = { ok: true, crewId: null };
  state.unlistedCrewId = null;
  state.crewAsks = [];
});

describe("an invite whose plan was opened up", () => {
  it("redirects the page and its link preview to the open crawl page", async () => {
    state.crew = { ok: true, crewId: OPEN_CREW };
    expect(await redirectTarget(() => PlanInvitePage(params))).toBe(`/social/crews/${OPEN_CREW}?plan=plan-opened`);
    expect(await redirectTarget(() => generateMetadata(params))).toBe(`/social/crews/${OPEN_CREW}?plan=plan-opened`);
    expect(state.crewAsks).toEqual(["plan-opened", "plan-opened"]);
  });

  it("carries the link capability to an unlisted crawl and keeps it out of the metadata", async () => {
    state.unlistedCrewId = OPEN_CREW;
    expect(await redirectTarget(() => PlanInvitePage(params))).toBe(`/social/crews/${OPEN_CREW}?share=${"a".repeat(32)}&plan=plan-opened`);
    expect((await generateMetadata(params)).title).toBe("This invite link isn't valid");
  });
});

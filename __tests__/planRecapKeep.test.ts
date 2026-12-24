// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ recaps: [] as { title: string }[], drafts: [] as object[] }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionJson: async (url: string, init: RequestInit) => {
    if (url === "/api/me/pending-plan-recaps") return { response: new Response(null, { status: 200 }), body: { drafts: sent.drafts } };
    sent.recaps.push(JSON.parse(String(init.body)).recap);
    return { response: new Response(null, { status: 201 }), body: { memory: { id: "memory" } } };
  },
}));
vi.mock("@/lib/planSessionCapability", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planSessionCapability")>(),
  readPlanCapabilitySnapshot: () => "seat|0|host",
  parsePlanCapabilitySnapshot: () => ({ token: "seat", role: "host" }),
}));

import { DEVICE_ACCOUNT_OWNER_KEY } from "@/lib/deviceAccountIdentity";
import { pendingPlanRecapFromCompletion, readPendingPlanRecap, writePendingPlanRecap } from "@/lib/planRecap";
import { keepNight } from "@/lib/planRecapKeep.client";
import type { PlanCompletionDTO } from "@/lib/plan";

const blank = pendingPlanRecapFromCompletion({
  id: "completion", planId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", ending: "get_home", completedAt: "2026-12-19T23:00:00Z", routeRevision: 1,
  routeSnapshot: [{ position: 0, venueId: "venue-one", venueName: "The Ship" }],
} as PlanCompletionDTO, "Saturday");

beforeEach(() => { localStorage.clear(); sent.recaps = []; sent.drafts = []; });

it("sends this account's own words, and never the words another account left on the device", async () => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "first");
  writePendingPlanRecap({ ...blank, title: "First person's words" });

  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "second");
  await keepNight(blank, new AbortController().signal);
  expect(sent.recaps.at(-1)?.title).toBe("Saturday");
  expect(readPendingPlanRecap(blank.planId)?.title).toBe("First person's words");

  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "first");
  sent.drafts = [{ ...blank, title: "First person's words" }];
  await keepNight(blank, new AbortController().signal);
  expect(sent.recaps.at(-1)?.title).toBe("First person's words");
  expect(readPendingPlanRecap(blank.planId)).toBeNull();
});

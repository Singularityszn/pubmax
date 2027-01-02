// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import RecapDetail from "@/components/plan/RecapDetail";

const viewer = vi.hoisted(() => ({ id: "first" as string | null, revision: 1, pending: false, unavailable: false, retry: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: viewer.id ? { id: viewer.id } : null,
    getCurrentUserId: () => viewer.id,
    accountRevision: viewer.revision,
    supabaseAuthState: viewer.unavailable ? "unavailable" : viewer.pending ? "unresolved" : viewer.id ? "authenticated" : "signed-out",
    retryIdentity: viewer.retry,
    loading: false,
  }),
}));

vi.mock("@/components/plan/RecapKeep", () => ({ default: () => null }));

const planId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const member = () => Response.json({
  visibility: "member", completed: true, stopCount: 1,
  view: {
    title: "Our Saturday", completedAt: "2026-12-19T21:00:00Z",
    route: [{ position: 0, venueId: "venue-one", venueName: "The Ship", caption: null }],
    pints: [], photos: [], ending: null, guardian: null, closingLine: "Home.",
    stats: { stopCount: 1, pintCount: 0, totalGbp: null, cheapestPintGbp: null },
  },
  kept: null, blank: { planId, completionId: "completion-one", title: "Our Saturday", stops: [] },
  night: {
    startTime: "2026-12-19T19:00:00Z", mates: [{ name: "Maya", here: true }, { name: "Unconfirmed guest", here: false }], drink: "Pints", picksPence: null, distance: null,
    stops: [{ position: 0, venueId: "venue-one", venueName: "The Ship", visited: true, imageUrl: null, pickPence: null }],
  },
});

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["switch", "sign out", "new revision", "unresolved identity", "late response", "failed session read", "signed out member", "plan change"] as const)(
  "keeps the previous member's recap out of the next session on %s",
  async (change) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", read);
    let currentPlan = planId;
    const render = () => act(async () => root.render(<RecapDetail planId={currentPlan} />));
    viewer.id = "first";
    viewer.revision = 1;
    viewer.pending = false;
    try {
      await render();
      if (change !== "late response") {
        await act(async () => first.resolve(member()));
        expect(host.textContent).toContain("Our Saturday");
        expect(host.textContent).toContain("Maya");
        expect(host.textContent).not.toContain("Unconfirmed guest");
        expect(host.textContent).toContain("The Ship");
        expect(host.querySelector(".recapNight__stops")).not.toBeNull();
      }
      if (change === "unresolved identity") {
        viewer.pending = true;
        await render();
        expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
        expect(host.textContent).toBe("");
        expect(read).toHaveBeenCalledTimes(1);
        viewer.pending = false;
      }
      if (change === "failed session read") {
        viewer.unavailable = true;
        await render();
        expect(host.textContent).not.toContain("Our Saturday");
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => host.querySelector("button")!.click());
        expect(viewer.retry).toHaveBeenCalledOnce();
        viewer.unavailable = false;
      }
      if (change === "plan change") {
        currentPlan = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      } else {
        if (change !== "new revision") viewer.id = change === "sign out" || change === "signed out member" ? null : "second";
        if (change !== "switch") viewer.revision++;
      }
      await render();
      expect(read.mock.calls[0]?.[1].signal.aborted).toBe(true);
      expect(host.textContent).not.toContain("Our Saturday");
      expect(host.textContent).not.toContain("The Ship");
      expect(host.querySelector(".recapNight__stops")).toBeNull();
      expect(read.mock.calls[1]?.[0]).toBe(`/api/plans/${currentPlan}/recap`);
      if (change === "signed out member") {
        await act(async () => second.resolve(member()));
        expect(host.textContent).toContain("The Ship");
        return;
      }
      await act(async () => second.resolve(Response.json({ visibility: "preview" })));
      if (change === "late response") await act(async () => first.resolve(member()));
      expect(host.querySelector("h1")?.textContent).toBe("Private recap");
      expect(host.querySelector(".nightScreen")).toBeNull();
      expect(read).toHaveBeenCalledTimes(2);
      if (change === "switch") {
        viewer.id = "first";
        viewer.revision++;
        read.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(member());
        await render();
        expect(host.textContent).toContain("Try again");
        await act(async () => host.querySelector("button")!.click());
        expect(host.textContent).toContain("Our Saturday");
        expect(host.textContent).toContain("The Ship");
      }
    } finally {
      viewer.unavailable = false;
      await act(async () => root.unmount());
    }
  },
);

it("keeps the recap when the signal drops on return, and clears it when access ends", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  viewer.id = "first";
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(member()).mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response(null, { status: 403 })));
  const comeBack = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => root.render(<RecapDetail planId={planId} />));
  await comeBack();
  expect(host.textContent).toContain("Our Saturday");
  await comeBack();
  expect(host.textContent).not.toContain("Our Saturday");
  await act(async () => root.unmount());
});

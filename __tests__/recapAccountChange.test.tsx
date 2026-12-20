// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import RecapDetail from "@/components/plan/RecapDetail";

const viewer = vi.hoisted(() => ({ id: "first" as string | null, revision: 1, pending: false }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: viewer.id ? { id: viewer.id } : null,
    getCurrentUserId: () => viewer.id,
    accountRevision: viewer.revision,
    providerAuthState: viewer.pending ? "unresolved" : viewer.id ? "authenticated" : "signed-out",
    loading: false,
  }),
}));

const planId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const member = () => Response.json({
  visibility: "member", completed: true, stopCount: 1, shareText: "Our Saturday",
  view: {
    title: "Our Saturday", completedAt: "2026-12-19T21:00:00Z",
    route: [{ position: 0, venueId: "venue-one", venueName: "The Ship", caption: null }],
    pints: [], photos: [], ending: null, guardian: null, closingLine: "Home.",
    stats: { stopCount: 1, pintCount: 0, totalGbp: null, cheapestPintGbp: null },
  },
});

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["switch", "sign out", "new revision", "unresolved identity", "late response"] as const)(
  "keeps the previous member's recap out of the next session on %s",
  async (change) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", read);
    const render = () => act(async () => root.render(<RecapDetail planId={planId} />));
    viewer.id = "first";
    viewer.revision = 1;
    viewer.pending = false;
    try {
      await render();
      if (change !== "late response") {
        await act(async () => first.resolve(member()));
        expect(host.textContent).toContain("Our Saturday");
        expect(host.textContent).toContain("The Ship");
        expect(host.querySelector(".recapShare")).not.toBeNull();
      }
      if (change === "unresolved identity") {
        viewer.pending = true;
        await render();
        expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
        expect(host.textContent).toBe("");
        expect(read).toHaveBeenCalledTimes(1);
        viewer.pending = false;
      }
      if (change !== "new revision") viewer.id = change === "sign out" ? null : "second";
      if (change !== "switch") viewer.revision++;
      await render();
      expect(read.mock.calls[0]?.[1].signal.aborted).toBe(true);
      expect(host.textContent).not.toContain("Our Saturday");
      expect(host.textContent).not.toContain("The Ship");
      expect(host.querySelector(".recapShare")).toBeNull();
      await act(async () => second.resolve(Response.json({ visibility: "preview" })));
      if (change === "late response") await act(async () => first.resolve(member()));
      expect(host.querySelector("h1")?.textContent).toBe("Private recap");
      expect(host.querySelector(".recapRoute")).toBeNull();
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
    }
  },
);

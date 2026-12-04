import { act } from "react";
import { describe, expect, it, vi } from "vitest";

type Generated = { stops: Array<{ venueId: string; venueName: string; reason: string }>; [key: string]: unknown };

export function registerPlanComposerSwapTest({ getFetchMock, generated, mountComposer, sortIt, settle }: {
  getFetchMock: () => ReturnType<typeof vi.fn<typeof fetch>>;
  generated: Generated;
  mountComposer: () => Promise<void>;
  sortIt: (query: string) => Promise<void>;
  settle: () => Promise<void>;
}): void {
describe("swapping one stop in place", () => {
  it("swaps to the generator's alternative and leaves the night lockable without a refresh", async () => {
    getFetchMock().mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = url.includes("/api/plans/generate")
        ? {
            ...generated,
            stops: [
              generated.stops[0],
              { ...generated.stops[1], estimatedPintPricePence: 520, alternatives: [{ venueId: "venue-c", venueName: "Pub C", estimatedPintPricePence: 480 }] },
            ],
          }
        : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");

    const swap = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.getAttribute("aria-label") === "Swap stop 2, currently Pub B")!;
    await act(async () => { swap.click(); });
    await settle();

    expect(document.querySelector("#plan-route-status")?.textContent).toBe("Stop 2 swapped to Pub C, £0.40 less.");
    expect(document.querySelector(".planComposer__routeStale")).toBeNull();
    expect(document.querySelector("#plan-lock-hint")?.textContent ?? "").not.toMatch(/Refresh the route/);
    expect(document.body.textContent).toContain("Pub C");
  });
});
}

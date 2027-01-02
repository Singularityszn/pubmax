// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SlidingDoors from "@/components/plan/SlidingDoors";
import { type PlanState } from "@/lib/plan";

vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: ({ stops }: { stops: Array<{ venueId: string }> }) =>
  createElement("div", { "data-testid": "comparison-map" }, stops.map((stop) => stop.venueId).join(",")) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state: PlanState = {
  plan: { id: "plan-one", title: "Friday", startTime: "2026-11-01T18:00:00.000Z", createdAt: "2026-10-31T12:00:00.000Z", routeRevision: 1 },
  stops: ["a", "b", "c"].map((venueId, position) => ({ venueId, venueName: `Pub ${venueId}`, position })), crew: [],
  context: { nightArea: "piccadilly-soho", daypart: "evening", partyType: "friends", groupSize: 3, stopCount: 3, budget: "value", budgetLimitPence: null, zeroProof: false, wetherspoonsPreferred: false, atmosphere: [], foodNeeds: [], accessibility: [], transportConstraints: [] },
};
let root: Root;
let container: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;

function button(text: string) {
  const element = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === text);
  if (!element) throw new Error(`Missing control: ${text}`);
  return element;
}

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/plans/generate") return Response.json({ grounded: true, groundingProof: "signed", operationKey: "generation-one", stops: [state.stops[0], { venueId: "d", venueName: "Pub d", position: 1 }, state.stops[1]] });
    if (url.startsWith("/api/venue/")) return Response.json({ venue: { longitude: -0.1, latitude: { a: 51.5, b: 51.51, c: 51.52, d: 51.505 }[url.slice(-1)] } });
    if (url.endsWith("/proposals")) return Response.json({ proposal: { id: "proposal-one" } }, { status: 201 });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Sliding Doors controls", () => {
  it("shows each pub's listed pint on every route, as the saved route does", async () => {
    const listed = (venueId: string, position: number, pence: number) => ({ venueId, venueName: `Pub ${venueId}`, position,
      estimatedPintPricePence: pence, priceServing: "pint", priceEvidence: { pence, confidenceState: "fresh", source: { label: "Menu", url: "https://pub.example/menu", observedAt: null } } });
    fetchMock.mockImplementationOnce(async () => Response.json({ grounded: true, groundingProof: "signed", operationKey: "generation-one",
      stops: [listed("a", 0, 500), listed("d", 1, 650), listed("b", 2, 550)] }));
    const planState: PlanState = { ...state, stops: state.stops.map((stop) => ({ ...stop, listedPint: { pence: 500, sourceUrl: null, sourceLabel: null, observedAt: null } })) };
    await act(async () => root.render(createElement(SlidingDoors, { planState, memberToken: "guest-token", onProposalCreated: vi.fn() })));
    await act(async () => button("Compare routes").click());
    expect([...container.querySelectorAll(".slidingDoors__price")].slice(0, 6).map((line) => line.textContent)).toEqual([
      "Pints · £5.00", "Pints · £5.00", "Pints · £5.00", "Pints · £5.00", "Pints · £6.50", "Pints · £5.50",
    ]);
  });

  it("compares without saving, then sends one proposal after an explicit choice", async () => {
    const submitted = vi.fn();
    await act(async () => root.render(createElement(SlidingDoors, { planState: state, memberToken: "guest-token", onProposalCreated: submitted })));
    await act(async () => button("Compare routes").click());
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/proposals"))).toHaveLength(0);
    expect(container.textContent).toContain("in a straight line");
    expect(container.querySelectorAll('[data-testid="comparison-map"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="comparison-map"]')?.textContent).toBe("a,b,c");
    await act(async () => container.querySelector<HTMLInputElement>('input[value="shorter-walk"]')!.click());
    expect(container.querySelector('[data-testid="comparison-map"]')?.textContent).toBe("a,d,b");
    await act(async () => { const send = button("Suggest route"); send.click(); send.click(); });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/proposals"))).toHaveLength(1);
    expect(submitted).toHaveBeenCalledTimes(1);
    for (const [url, init] of fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/"))) {
      expect(init?.cache).toBe("no-store");
      expect(new Headers(init?.headers).get("authorization")).toBe(String(url).endsWith("/proposals") ? "Bearer guest-token" : null);
    }
    expect(state.stops.map((stop) => stop.venueId)).toEqual(["a", "b", "c"]);
  });

  it("discards a comparison after the owner or saved revision changes", async () => {
    const props = { planState: state, memberToken: "cookie-seat", ownerKey: "account-one:1", onProposalCreated: vi.fn() };
    await act(async () => root.render(createElement(SlidingDoors, props)));
    await act(async () => button("Compare routes").click());
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    await act(async () => root.render(createElement(SlidingDoors, { ...props, planState: { ...state, plan: { ...state.plan, routeRevision: 2 } } })));
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(container.textContent).toContain("The route changed");
    await act(async () => root.render(createElement(SlidingDoors, { ...props, ownerKey: "account-two:2" })));
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(container.textContent).not.toContain("The route changed");
  });

  it("keeps retry keys with their payload after a lost response and an option change", async () => {
    const original = fetchMock.getMockImplementation()!;
    const submissions: Array<{ key: string; body: string }> = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/plans/generate") {
        const candidate = await original(url, init);
        const body = await candidate.json();
        const generatedBefore = fetchMock.mock.calls.filter(([path]) => path === "/api/plans/generate").length;
        return Response.json(generatedBefore === 2 ? { ...body, operationKey: "generation-twist", stops: [state.stops[0], state.stops[1], { venueId: "d", venueName: "Pub d", position: 2 }] } : body);
      }
      if (url.endsWith("/proposals")) {
        submissions.push({ key: new Headers(init?.headers).get("idempotency-key") ?? "", body: String(init?.body) });
        throw new Error("The response was lost.");
      }
      return original(url, init);
    });
    await act(async () => root.render(createElement(SlidingDoors, { planState: state, memberToken: "guest-token", onProposalCreated: vi.fn() })));
    await act(async () => button("Compare routes").click());
    await act(async () => container.querySelector<HTMLInputElement>('input[value="shorter-walk"]')!.click());
    await act(async () => button("Suggest route").click());
    await act(async () => container.querySelector<HTMLInputElement>('input[value="plot-twist"]')!.click());
    await act(async () => button("Suggest route").click());
    await act(async () => container.querySelector<HTMLInputElement>('input[value="shorter-walk"]')!.click());
    await act(async () => button("Suggest route").click());
    expect(submissions).toHaveLength(3);
    expect(submissions[0]!.key).toBeTruthy();
    expect(submissions[1]!.key).not.toBe(submissions[0]!.key);
    expect(submissions[2]).toEqual(submissions[0]);
    expect(JSON.parse(submissions[1]!.body).stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["a", "b", "d"]);
  });
});

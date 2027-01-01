// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true, usePlanActionRecovery: () => false }));

import NightCrawlMode from "@/components/plan/NightCrawlMode";
import { markActivePlan, readActivePlan, setActivePlanStopIndex } from "@/lib/activePlan";
import type { NightContext } from "@/lib/nightPlanning";
import type { PlanState } from "@/lib/plan";
import { clearPlanCapability, PLAN_HTTP_ONLY_SESSION, writePlanCapability } from "@/lib/planSessionCapability";

const planId = "11111111-1111-4111-8111-111111111111";
const now = new Date().toISOString();
const pub = (venueId: string, venueName: string, position: number) => ({ venueId, venueName, position });
const saved: PlanState = {
  plan: { id: planId, title: "Tonight", startTime: now, createdAt: now, routeRevision: 3 },
  stops: [pub("first", "First Arms", 0), pub("second", "Second Arms", 1), pub("third", "Third Arms", 2)],
  crew: [],
  context: { nightArea: "piccadilly-soho", drinkCategory: "beer", stopCount: 3 } as NightContext,
  actions: [{ id: "a", type: "arrived", stopPosition: 0, venueId: "first", routeRevision: 3, ending: null, createdAt: now }],
};
let host: HTMLDivElement;
let root: Root;
let server: PlanState;
let patches: Array<{ stops: Array<{ venueId: string }>; expectedRouteRevision: number }>;

// The panel loads on demand, and its first load can outlast a wait on a cold machine.
beforeAll(async () => { await import("@/components/plan/NightStopChange"); }, 60_000);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear();
  sessionStorage.clear();
  markActivePlan(planId, now);
  setActivePlanStopIndex(1);
  server = saved;
  patches = [];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/presentation")) return Response.json({
      routeRevision: server.plan.routeRevision, memberId: "viewer", canEdit: false, mysteryEnabled: false,
    });
    if (url.endsWith("/generate")) {
      return Response.json({ inferredContext: server.context, stops: server.stops.map((stop) => ({ ...stop, alternatives: stop.position === 1
        ? [{ venueId: "third", venueName: "Third Arms" }, { venueId: "fourth", venueName: "Fourth Arms", estimatedPintPricePence: 615,
          priceServing: "pint", priceEvidence: { pence: 615, source: { label: "Menu", url: "https://example.com/menu", observedAt: now } } }] : [] })) });
    }
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push(body);
      if (body.expectedRouteRevision !== server.plan.routeRevision) return Response.json({ error: "changed" }, { status: 409 });
      server = { ...server, plan: { ...server.plan, routeRevision: 4 }, stops: body.stops.map((stop: object, position: number) => ({ ...stop, position })) };
      return Response.json(server);
    }
    if (url.endsWith("/actions")) {
      const { type, stopPosition, venueId, expectedRouteRevision } = JSON.parse(String(init?.body));
      server = { ...server, actions: [...server.actions!, {
        id: "b", type, stopPosition, venueId, routeRevision: expectedRouteRevision, ending: null, createdAt: now,
      }] };
      return Response.json(server);
    }
    return url.endsWith(`/api/plans/${planId}`) ? Response.json(server) : Response.json({}, { status: 404 });
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearPlanCapability(planId);
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find((row) => row.textContent?.startsWith(label));
async function settle(check: () => void) {
  await vi.waitFor(async () => { await act(async () => {}); check(); }, { timeout: 5_000 });
}
async function open(role: "host" | "guest") {
  writePlanCapability(planId, { token: PLAN_HTTP_ONLY_SESSION, role, collaborationAuthorized: true });
  await act(async () => root.render(createElement(NightCrawlMode, { planId, initialState: server })));
  await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Second Arms"));
}
async function askForPub() {
  await settle(() => expect(button("Ask Pub Pal")).toBeDefined());
  await act(async () => button("Ask Pub Pal")!.click());
  await settle(() => expect(host.textContent).toContain("Fourth Arms"));
  expect(patches).toEqual([]);
}

it("shows the same named beer on both sides of a mid-walk change", async () => {
  server = { ...saved, context: { ...saved.context!, beerId: "guinness" },
    stops: saved.stops.map((stop) => ({ ...stop, listedPint: {
      beerId: "guinness", pence: 645, sourceUrl: "https://example.com/menu", sourceLabel: "Menu", observedAt: now,
    } })) };
  await open("host");
  await askForPub();
  expect(host.textContent).toContain("£6.15");
  expect(host.textContent).toContain("Guinness");
  expect(host.textContent).toContain("£0.30 less");
});

it("does not show an arrival at the pub that replaced a previous stop", async () => {
  server = { ...saved, actions: saved.actions!.map(action => ({ ...action, venueId: "former", routeRevision: 2 })) };
  await open("guest");
  expect(host.querySelector(".nightCrawl__done")?.textContent).not.toContain("Checked in");
});

it("changes only the next stop, once, after the host confirms", async () => {
  await open("host");
  await askForPub();
  await act(async () => { button("Change stop")!.click(); button("Change stop")!.click(); });
  await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Fourth Arms"));
  expect(patches).toHaveLength(1);
  expect(patches[0]!.stops.map((stop) => stop.venueId)).toEqual(["first", "fourth", "third"]);
  expect(readActivePlan()?.stopIndex).toBe(1);
  expect(host.querySelector(".nightCrawl__doneMeta")?.textContent).toBe("Checked in");
});

it("keeps the route when the host cancels, and gives a guest no way to change it", async () => {
  await open("host");
  await askForPub();
  await act(async () => button("Keep route")!.click());
  expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Second Arms");
  await act(async () => writePlanCapability(planId, { token: "guest-seat", role: "guest", collaborationAuthorized: true }));
  await settle(() => expect(button("Ask Pub Pal")).toBeUndefined());
  expect(button("We are here")).toBeDefined();
  expect(patches).toEqual([]);
});

it("saves nothing over a newer route and shows that route", async () => {
  await open("host");
  await askForPub();
  server = { ...saved, plan: { ...saved.plan, routeRevision: 4 }, stops: [saved.stops[0]!, pub("fifth", "Fifth Arms", 1), saved.stops[2]!] };
  await act(async () => button("Change stop")!.click());
  await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Fifth Arms"));
  await settle(() => expect(host.textContent).toContain("Yours wasn't saved"));
  expect(server.stops[1]!.venueId).toBe("fifth");
});

it("keeps a check-in when a read that began before it answers last", async () => {
  await open("host");
  const before = Response.json(server);
  const live = vi.mocked(fetch).getMockImplementation()!;
  let answer: (late: Response) => void = () => {};
  vi.mocked(fetch).mockImplementation((input, init) => String(input).endsWith(`/api/plans/${planId}`)
    ? new Promise((resolve) => { answer = resolve; }) : live(input, init));
  const reads = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith(`/api/plans/${planId}`)).length;
  const started = reads();
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle(() => expect(reads()).toBe(started + 1));
  await act(async () => button("We are here")!.click());
  const checkedIn = () => [...host.querySelectorAll(".nightCrawl__doneMeta")].map((row) => row.textContent);
  await settle(() => expect(checkedIn()).toEqual(["Checked in", "Checked in"]));
  await settle(() => expect(button("We are here")!.disabled).toBe(false));
  await act(async () => answer(before));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(checkedIn()).toEqual(["Checked in", "Checked in"]);
});

it("shows a guest the pub the host changed while their phone was away", async () => {
  await open("guest");
  server = { ...server, plan: { ...server.plan, routeRevision: 4 },
    stops: server.stops.map((stop) => stop.position === 1 ? pub("fourth", "Fourth Arms", 1) : stop) };
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Fourth Arms"));
});

it("keeps the next pub's name when the signal drops", async () => {
  await open("guest");
  await settle(() => expect(host.querySelector(".planMystery")?.getAttribute("aria-busy")).toBe("false"));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await act(async () => { await new Promise((done) => setTimeout(done)); });
  expect(fetch).toHaveBeenCalled();
  expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Second Arms");
});

it("drops the second tap of a double tap when it lands on a pub link", async () => {
  await open("host");
  const tap = (on: Element) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: 40, clientY: 300 });
    on.dispatchEvent(event);
    return event;
  };
  await act(async () => { tap(button("We are here")!); });
  const link = host.querySelector(".nightCrawl__stack a[href^='/pubs/']")!;
  const reached = vi.fn();
  link.addEventListener("click", reached);
  await act(async () => { tap(link); });
  expect(reached).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRepeatNightPlan } from "@/components/plan/useRepeatNightPlan";

const { createPlan, seat } = vi.hoisted(() => ({ createPlan: vi.fn(), seat: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: createPlan }));
vi.mock("@/lib/authProviderRevision", () => ({ readProviderAccountSignal: () => new AbortController().signal }));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: seat, restorePlanCapability: async () => null, writePlanCapability: () => undefined,
}));
vi.mock("@/lib/planInviteTokenClient", () => ({ refreshPlanInviteToken: async (planId: string) => `token-${planId}` }));
vi.mock("@/lib/planCrewInviteUrl", () => ({ planInviteShareUrl: (token: string) => `https://pubmaxxing.test/invite/${token}` }));

type Night = ReturnType<typeof useRepeatNightPlan>;

const KEY = "pubmax-meet-here:user-1:venue-1";
const pub = { venueId: "venue-1", name: "The Belle Vue", area: "" };
const host = { id: "m1", name: "Jo" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let node: HTMLDivElement;
let root: Root;
let startTime: string;
const nights = new Map<string, Night>();
let plan: { stops: Array<{ venueId: string }>; crew: unknown[] };
let replies: { counts: { going: number; maybe: number }; guests: unknown[] };
let patch: () => Promise<Response>;

function Probe({ name }: { name: string }): null {
  nights.set(name, useRepeatNightPlan(KEY, { pub, startTime }));
  return null;
}

function open(...names: string[]): void {
  act(() => root.render(names.map((name) => createElement(Probe, { key: name, name }))));
}

function hold(saved: { planId: string | null; shared: boolean }): void {
  window.sessionStorage.setItem(KEY, JSON.stringify({ pub, startTime, request: null, ...saved }));
}

function night(name: string): Night {
  const held = nights.get(name);
  if (!held) throw new Error(`The night ${name} did not render`);
  return held;
}

const patches = () => seat.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  startTime = new Date(Date.now() + 3_600_000).toISOString();
  nights.clear();
  plan = { stops: [{ venueId: pub.venueId }], crew: [host] };
  replies = { counts: { going: 0, maybe: 0 }, guests: [] };
  patch = async () => json({});
  seat.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => (
    init?.method === "PATCH" ? patch() : json({ plan: { id: "plan-1", title: "Pub night" }, ...plan, inviteToken: "token-plan-1" })
  ));
  createPlan.mockReset().mockImplementation(async () => json({ plan: { plan: { id: "plan-2" } } }));
  vi.stubGlobal("fetch", vi.fn(async () => json({ summary: replies })));
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
});

afterEach(() => {
  act(() => root.unmount());
  node.remove();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("calling a one-pub night off", () => {
  it("cancels a night nobody has seen", async () => {
    hold({ planId: "plan-1", shared: false });
    open("a");
    let result!: Awaited<ReturnType<Night["cancel"]>>;
    await act(async () => { result = await night("a").cancel(); });
    expect(result.ok).toBe(true);
    expect(patches()).toHaveLength(1);
    expect(night("a").draft.planId).toBeNull();
  });

  it.each([
    ["the link was shared from here", true, () => hold({ planId: "plan-1", shared: true })],
    ["a friend has replied", true, () => { replies = { counts: { going: 0, maybe: 1 }, guests: [{ id: "g1", displayName: "Sam", status: "maybe" }] }; }],
    ["a friend has joined", true, () => { plan.crew = [host, { id: "m2", name: "Sam" }]; }],
    ["the host has added a stop", true, () => { plan.stops = [{ venueId: pub.venueId }, { venueId: "venue-2" }]; }],
    ["the replies cannot be read", false, () => { vi.stubGlobal("fetch", vi.fn(async () => json({}, 503))); }],
  ])("never cancels once %s", async (_, kept, arrange) => {
    hold({ planId: "plan-1", shared: false });
    arrange();
    open("a");
    let result!: Awaited<ReturnType<Night["cancel"]>>;
    await act(async () => { result = await night("a").cancel(); });
    expect(result.ok).toBe(false);
    expect("kept" in result).toBe(kept);
    expect(patches()).toHaveLength(0);
    expect(night("a").draft.planId).toBe("plan-1");
  });

  it.each([
    ["makes a new Plan when the cancel goes through", 200, 1, "plan-2"],
    ["keeps the Plan when the cancel fails", 503, 0, "plan-1"],
  ])("never shows a Plan whose cancel is still on its way: %s", async (_, status, created, planId) => {
    hold({ planId: "plan-1", shared: false });
    let answer!: (response: Response) => void;
    let sent!: () => void;
    const reached = new Promise<void>((resolve) => { sent = resolve; });
    patch = () => new Promise<Response>((resolve) => { answer = resolve; sent(); });
    open("a", "b");
    let invited!: ReturnType<Night["invite"]>;
    await act(async () => {
      const cancelled = night("a").cancel();
      invited = night("b").invite({ title: "Pub night" });
      await reached;
      expect(createPlan).not.toHaveBeenCalled();
      answer(json({}, status));
      await cancelled;
      await invited;
    });
    expect(await invited).toMatchObject({ ok: true, url: `https://pubmaxxing.test/invite/token-${planId}` });
    expect(createPlan).toHaveBeenCalledTimes(created);
    expect(night("b").draft.planId).toBe(planId);
  });
});

// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NightCrawlMode from "@/components/plan/NightCrawlMode";
import PlanMutationOutboxWake from "@/components/plan/PlanMutationOutboxWake";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY } from "@/lib/deviceAccountIdentity";
import { markActivePlan, readActivePlan, setActivePlanEndingPreview } from "@/lib/activePlan";
import { NIGHT_CRAWL_ROUTE_CHANGED_NOTE } from "@/lib/nightCrawl";
import { clearPlanCapability, PLAN_HTTP_ONLY_SESSION, writePlanCapability } from "@/lib/planSessionCapability";
import { __resetPlanMutationOutboxForTests, enqueueNightCrawlAction, listPlanMutationOutbox } from "@/lib/planMutationOutbox";
import { keepHeldCheckIns, loseGuestCheckIns } from "@/lib/planHeldCheckIns";
import type { PlanState } from "@/lib/plan";
import type { OutingStepsBridge } from "@/lib/nativeOutingSteps";

const native = vi.hoisted(() => ({ bridge: null as OutingStepsBridge | null }));
const queueFile = vi.hoisted(() => ({ missing: false, asked: 0 }));
vi.mock("@/components/plan/PlanMutationOutboxHost", async (original) => {
  queueFile.asked += 1;
  if (queueFile.missing) throw new Error("ChunkLoadError");
  return original();
});
vi.mock("@/lib/nativeOutingSteps", () => ({ loadOutingStepsBridge: async () => native.bridge }));

const planId = "11111111-1111-4111-8111-111111111111";
const plan: PlanState = {
  plan: { id: planId, title: "Tonight", startTime: new Date().toISOString(), createdAt: new Date().toISOString() },
  stops: [{ venueId: "first", venueName: "First Arms", position: 0 }, { venueId: "second", venueName: "Second Arms", position: 1 }],
  crew: [], actions: [],
};
let host: HTMLDivElement;
let root: Root;
let actionStatus: number | "network" | "route_changed";
let actionCalls: number;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear();
  sessionStorage.clear();
  __resetPlanMutationOutboxForTests();
  markActivePlan(planId, plan.plan.startTime);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  actionStatus = 200;
  actionCalls = 0;
  native.bridge = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/actions")) {
      actionCalls += 1;
      if (actionStatus === "network") throw new TypeError("offline");
      if (actionStatus === "route_changed") {
        return Response.json({ error: NIGHT_CRAWL_ROUTE_CHANGED_NOTE, code: "PLAN_ROUTE_CHANGED", retryable: false }, { status: 409 });
      }
      return Response.json(actionStatus === 200 ? plan : {
        error: { code: actionStatus === 403 ? "PLAN_ACTION_FORBIDDEN" : "MALFORMED_REQUEST", retryable: false },
      }, { status: actionStatus });
    }
    return Response.json(plan);
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearPlanCapability(planId);
  __resetPlanMutationOutboxForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  history.replaceState(null, "", "/");
});

async function render(role: "host" | "guest", collaborationAuthorized: boolean) {
  writePlanCapability(planId, { token: PLAN_HTTP_ONLY_SESSION, role, collaborationAuthorized });
  await act(async () => root.render(createElement(NightCrawlMode, { planId, initialState: plan })));
}

// The outbox flush runs on fetch and Response.json() promises that settle
// outside a single act() turn, later on a loaded machine. Each poll flushes
// React's queued work first, because an update made inside one long act()
// scope is not committed until that scope ends.
async function settle(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {});
    check();
  }, { timeout: 5_000 });
}

function action(label: string) {
  return [...host.querySelectorAll("button")].find((button) => button.textContent?.trimStart().startsWith(label));
}

// The action buttons stay disabled while a tap is in flight, as a person sees
// them, so a tap is finished only once they are enabled again.
async function tap(label: string) {
  await act(async () => action(label)!.click());
  await settle(() => {
    for (const button of host.querySelectorAll<HTMLButtonElement>(".nightCrawl__actions button")) {
      expect(button.disabled).toBe(false);
    }
  });
}

describe("Night mode action permissions and recovery", () => {
  it.each([false, true])("reads the route after bootstrap and removes it after revocation (collapsed: %s)", async (collapsed) => {
    const preview = { visibility: "preview", stopCount: 2 };
    const initialState = { ...plan, stops: [], crew: [], actions: [] };
    let releaseSession!: (response: Response) => void;
    const session = new Promise<Response>((resolve) => { releaseSession = resolve; });
    let member = false;
    let previewReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/session")) {
        return member ? Response.json({ active: false }) : session;
      }
      if (!member) previewReads += 1;
      return Response.json(member ? plan : preview);
    }));
    await act(async () => root.render(createElement(NightCrawlMode, { planId, initialState })));
    await settle(() => {
      expect(previewReads).toBeGreaterThan(0);
      expect(host.querySelector('[role="dialog"]')).not.toBeNull();
      expect(host.querySelector(".nightCrawl__heroName")).toBeNull();
    });
    await act(async () => {
      member = true;
      releaseSession(Response.json({ active: true, role: "guest", collaborationAuthorized: false }));
    });
    await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("First Arms"));
    expect(action("We are here")).toBeUndefined();
    expect(action("Skip it")).toBeUndefined();

    let releaseOldRead!: (response: Response) => void;
    const oldRead = new Promise<Response>((resolve) => { releaseOldRead = resolve; });
    let oldReadStarted = false;
    vi.mocked(fetch).mockImplementation(async () => {
      oldReadStarted = true;
      return oldRead;
    });
    await act(async () => writePlanCapability(planId, {
      token: PLAN_HTTP_ONLY_SESSION, role: "guest", collaborationAuthorized: true,
    }));
    await settle(() => expect(oldReadStarted).toBe(true));
    if (collapsed) await act(async () => action("Full plan")!.click());
    const readsBeforeRevocation = previewReads;
    // The server has revoked access. The new capability snapshot triggers a
    // preview read even when the overlay is closed.
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).endsWith("/session")) return Response.json({ active: false });
      previewReads += 1;
      return Response.json(preview);
    });
    await act(async () => clearPlanCapability(planId));
    await settle(() => expect(previewReads).toBeGreaterThan(readsBeforeRevocation));
    await act(async () => releaseOldRead(Response.json(plan)));
    if (collapsed) await act(async () => action("Night mode")!.click());
    expect(host.querySelector(".nightCrawl__heroName")).toBeNull();
    expect(host.textContent).not.toContain("First Arms");
    expect(host.textContent).not.toContain("Second Arms");
    expect(actionCalls).toBe(0);
  });

  it.each(["host", "guest"] as const)("lets an authorized %s arrive and skip", async (role) => {
    await render(role, true);
    for (const label of ["We are here", "Skip it"]) {
      await tap(label);
      expect(readActivePlan()?.stopIndex).toBe(1);
    }
    await settle(() => {
      expect(actionCalls).toBe(2);
      expect(listPlanMutationOutbox(planId)).toEqual([]);
    });
  });

  it("skips one pub on a double tap, and never offers a check-in at a closed one", async () => {
    const pub = (venueId: string, position: number) => ({ venueId, venueName: `Pub ${position + 1}`, position });
    let live: PlanState = { ...plan, stops: [pub("first", 0), pub("second", 1), pub("venue-s3qcbm", 2)], actions: [] };
    const skips: number[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/actions")) {
        const { stopPosition, venueId } = JSON.parse(String(init?.body));
        skips.push(stopPosition);
        live = { ...live, actions: [...live.actions!, { id: `skip-${stopPosition}`, type: "skipped", stopPosition, venueId, routeRevision: 1, ending: null, createdAt: new Date().toISOString() }] };
      }
      return Response.json(live);
    });
    writePlanCapability(planId, { token: PLAN_HTTP_ONLY_SESSION, role: "host", collaborationAuthorized: true });
    await act(async () => root.render(createElement(NightCrawlMode, { planId, initialState: live })));
    const touch = async (at: number) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: 100, clientY: 500 });
      Object.defineProperty(event, "timeStamp", { value: at });
      await act(async () => action("Skip it")!.dispatchEvent(event));
      await settle(() => expect(action("Skip it")?.disabled ?? false).toBe(false));
    };
    await touch(1_000);
    await touch(1_200);
    expect(skips).toEqual([0]);
    await tap("Skip it");
    expect(action("We are here")).toBeUndefined();
    await tap("Skip it");
    await settle(() => expect(host.textContent).toContain("Every pub was skipped."));
    expect(action("We are here")).toBeUndefined();
  });

  it("skips the next pub, not the one that the card is still holding a check-in for", async () => {
    await render("host", true);
    await act(async () => void await enqueueNightCrawlAction({
      planId, type: "arrived", stop: plan.stops[0]!, expectedRouteRevision: 1,
      idempotencyKey: "card-tap", fingerprint: "card-tap", previousCursor: 0, optimisticCursor: 1, undoable: true,
    }));
    await settle(() => expect(host.querySelector(".nightCrawl__heroName")?.textContent).toBe("Second Arms"));
    await tap("Skip it");
    await settle(() => expect(actionCalls).toBe(2));
    const sent = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/actions"))
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent).toMatchObject([{ type: "arrived", venueId: "first" }, { type: "skipped", venueId: "second" }]);
  });

  it("makes way for the ending when a read finds the last check-in, once", async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ...plan, actions: [
      { id: "last", type: "arrived", stopPosition: 1, venueId: "second", routeRevision: 1, ending: null, createdAt: new Date().toISOString() },
    ] }));
    await render("guest", true);
    await settle(() => expect(host.querySelector('[role="dialog"]')).toBeNull());
    await act(async () => action("Night mode")!.click());
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it.each([403, 400] as const)("rolls back HTTP %s without suggesting a signal retry", async (status) => {
    actionStatus = status;
    await render("host", true);
    await tap("Skip it");
    await settle(() => {
      expect(readActivePlan()?.stopIndex).toBe(0);
      expect(host.textContent).toContain("Stop 1 of 2");
      expect(host.querySelector('[role="status"][data-tone]')?.textContent).toMatch(
        status === 403 ? /permission|host/i : /rejected|full plan/i,
      );
    });
    const note = host.querySelector('[role="status"]');
    expect(note?.textContent).not.toMatch(/signal/i);
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(actionCalls).toBe(1);
  });

  it("holds an offline action and confirms it when signal returns", async () => {
    actionStatus = "network";
    await render("host", true);
    await tap("We are here");
    await settle(() => {
      expect(readActivePlan()?.stopIndex).toBe(1);
      expect(host.textContent).toContain("Saved on this phone");
      expect(host.querySelector(".nightCrawl__doneMeta")?.textContent).toBe("Check-in waiting to send");
      expect(listPlanMutationOutbox(planId)[0]?.status).toBe("pending");
    });
    const attemptsBeforeOnline = actionCalls;
    actionStatus = 200;
    await act(async () => window.dispatchEvent(new Event("online")));
    await settle(() => {
      expect(actionCalls).toBe(attemptsBeforeOnline + 1);
      expect(listPlanMutationOutbox(planId)).toEqual([]);
      expect(host.textContent).not.toContain("Saved on this phone");
    });
  });

  it("keeps the way home at one pub when the check-in there is refused", async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    actionStatus = "network";
    const api = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).includes("/api/venue/")
      ? Response.json({ venue: { latitude: 51.5, longitude: -0.1, kind: "pub" } }) : api(input, init));
    await render("host", true);
    await tap("We are here");
    await settle(() => expect(host.textContent).toContain("Saved on this phone"));
    const wayHome = () => host.querySelector("dialog")?.textContent;
    await act(async () => action("Get home")!.click());
    await settle(() => expect(wayHome()).toContain("From First Arms"));
    actionStatus = 403;
    await act(async () => window.dispatchEvent(new Event("online")));
    await settle(() => expect(host.textContent).not.toContain("Saved on this phone"));
    expect(wayHome()).toContain("From First Arms");
    await act(async () => root.render(null));
    setActivePlanEndingPreview(planId, "get_home", { venueId: "second", venueName: "Second Arms" });
    await render("host", true);
    await act(async () => action("Get home")!.click());
    await settle(() => expect(wayHome()).toContain("From Second Arms"));
  });

  it("sends a held check-in from any page, also when the queue's own file does not load at first", async () => {
    actionStatus = "network";
    await render("host", true);
    await tap("We are here");
    await settle(() => expect(listPlanMutationOutbox(planId)[0]?.status).toBe("pending"));
    queueFile.missing = true;
    await act(async () => root.render(createElement(PlanMutationOutboxWake)));
    await settle(() => expect(queueFile.asked).toBe(1));
    actionStatus = 200;
    actionCalls = 0;
    queueFile.missing = false;
    await act(async () => window.dispatchEvent(new Event("online")));
    await settle(() => {
      expect(actionCalls).toBe(1);
      expect(listPlanMutationOutbox(planId)).toEqual([]);
    });
  });

  it.each(["removed", "removed, and the server has it", "for a replaced pub", "unstamped", "a guest's, and an account signs in", "a guest's, and the page opens again"])("a held check-in that is %s", async (how) => {
    actionStatus = "network";
    await render("host", true);
    await tap("We are here");
    await settle(() => expect(host.textContent).toContain("Saved on this phone"));
    const sent = how.endsWith("has it");
    const binding = how === "unstamped" ? {} : { venueId: sent ? "first" : "old-pub", routeRevision: 1 };
    vi.mocked(fetch).mockImplementation(async () => Response.json(sent || how === "for a replaced pub" || how === "unstamped"
      ? { ...plan, actions: [{ id: "sent", type: "arrived", stopPosition: 0, ending: null, createdAt: new Date().toISOString(), ...binding }] }
      : plan));
    if (how.endsWith("again")) await act(async () => root.render(null));
    await act(async () => {
      if (how.startsWith("a guest's")) loseGuestCheckIns(localStorage, "user-a");
      else keepHeldCheckIns(localStorage, () => false);
      if (how.endsWith("again")) {
        setProviderIdentity("supabase", "user-a");
        setProviderAuthState("supabase", "authenticated");
        localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
        root.render(createElement(NightCrawlMode, { planId, initialState: plan }));
      }
    });
    await settle(() => {
      expect(host.textContent).not.toContain("Saved on this phone");
      expect(host.querySelector(".nightCrawl__note")?.textContent).toBe(sent ? undefined : "Your check-in didn't send. Please check in again.");
      expect(host.querySelector(".nightCrawl__doneMeta")?.textContent).toBe(sent ? "Checked in" : undefined);
      expect(host.textContent).toContain(sent ? "Stop 2 of 2" : "Stop 1 of 2");
    });
    setProviderIdentity("supabase", null);
    setProviderAuthState("supabase", "unresolved");
  });
});

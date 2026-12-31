// @vitest-environment jsdom

// A PRIVATE ONE-USE INVITE OPENS THE JOIN FORM IT WAS MADE FOR.
//
// "Create private invite" mints 32 random bytes as 64 lowercase hex and puts
// them in the plan link's #invite= hash, and the join route redeems that
// token. The crew panel knew only the 32-hex classic link, so it told a guest
// the link was not valid. These cases render the crew panel the way a guest
// meets it, for each kind of link. The server still decides whether a
// well-shaped token is real, unexpired and unused.

import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLAN = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
const ONE_USE_TOKEN = "3f".repeat(32);
const CLASSIC_TOKEN = "a1".repeat(16);
const MALFORMED_LINE = "This invite link doesn't work.";
const NO_LINK_LINE = "Open the invite link from your host to join.";

const seams = vi.hoisted(() => ({
  joins: [] as Array<{ url: string; body: unknown }>,
  joinAnswer: null as (() => Response | Promise<Response>) | null,
  writeCapability: vi.fn(),
  account: { userId: "user-priya" as string | null, handle: "priya" as string | null },
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: seams.account.userId ? { id: seams.account.userId } : null,
    handle: seams.account.handle,
    identityResolved: true,
    identityUnavailable: false,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    signedIn: seams.account.userId !== null,
    signedOut: seams.account.userId === null,
    unresolved: false,
  }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn(), trackMeaningfulCoreAction: vi.fn() }));
vi.mock("@/lib/authRedirect", () => ({ HANDLE_CLAIM_NEXT: "/u/you", subscribeToAuthFragmentRestored: vi.fn(() => () => {}) }));
vi.mock("@/lib/crewRealtime", () => ({ subscribeToPlanCrew: vi.fn(() => () => {}) }));
vi.mock("@/lib/identityNudge", () => ({ isIdentityNudgePending: () => false, recordPlanNudgeTrigger: vi.fn() }));
vi.mock("@/lib/webPushPrompt", () => ({ recordWebPushHighIntentAction: vi.fn() }));
vi.mock("@/lib/planMutationKey", () => ({
  persistentPlanMutationKey: vi.fn(async () => "join-request-key"),
  clearPersistentPlanMutationKey: vi.fn(),
}));
// A signed-out guest in a fresh browser holds no capability for this Plan.
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init),
  parsePlanCapabilitySnapshot: () => ({ token: "", collaborationAuthorized: false, role: null }),
  planCapabilityEvent: (id: string) => `pubmax:plan-capability:${id}`,
  readPlanCapabilitySnapshot: () => "|0|",
  restorePlanCapability: vi.fn().mockResolvedValue(null),
  writePlanCapability: seams.writeCapability,
}));
// The join request is the boundary: what the form sends, and the route's answer.
vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: vi.fn(async (url: string, init: RequestInit) => {
    seams.joins.push({ url, body: JSON.parse(String(init.body)) });
    return seams.joinAnswer?.() ?? Response.json({ memberToken: "guest-token", collaborationAuthorized: true });
  }),
}));

import PlanCrew from "@/components/plan/PlanCrew";
import InvitePrivacyPreview from "@/components/plan/InvitePrivacyPreview";
import { resetPlanMemberReadsForTests } from "@/lib/planMemberRead";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";

let host: HTMLDivElement;
let root: Root;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function openCrew(hash: string): Promise<void> {
  window.history.replaceState(null, "", `/plan/${PLAN}${hash}`);
  await act(async () => root.render(createElement(Fragment, null,
    createElement(InvitePrivacyPreview, { planId: PLAN, allowJoin: true, preview: {
      hostName: "Sam", areaName: null, startLabel: "19:00", stopCount: 3,
      vibeLabel: null, accessibilitySummary: null,
    } }),
    createElement(PlanCrew, { planId: PLAN, hostName: "Sam" }),
  )));
  await settle();
}

function joinButton(): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>('.planCrew__join button[type="submit"]');
}

async function join(): Promise<void> {
  const submit = joinButton();
  if (!submit) throw new Error("The join button is not on screen.");
  await act(async () => submit.click());
  await settle();
}

/** Tap the account door and return every address the page sent the guest to. */
async function tapAccountDoor(): Promise<string[]> {
  const assigned: string[] = [];
  const realWindow = window;
  const location = {
    get pathname() { return realWindow.location.pathname; },
    get search() { return realWindow.location.search; },
    get hash() { return realWindow.location.hash; },
    assign: (url: string | URL) => { assigned.push(String(url)); },
  };
  vi.stubGlobal("window", new Proxy(realWindow, {
    get: (target, key) => key === "location" ? location : Reflect.get(target, key, target),
  }));
  try {
    await join();
  } finally {
    vi.stubGlobal("window", realWindow);
  }
  return assigned;
}

async function remount(hash: string): Promise<void> {
  act(() => root.unmount());
  root = createRoot(host);
  await openCrew(hash);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seams.joins.length = 0;
  seams.joinAnswer = null;
  seams.writeCapability.mockClear();
  sessionStorage.clear();
  seams.account.userId = "user-priya";
  seams.account.handle = "priya";
  resetPlanMemberReadsForTests();
  // The preview projection a non-member reads carries no crew.
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ visibility: "preview" })));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetPlanMemberReadsForTests();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the crew panel and a guest's invite link", () => {
  it.each([["classic", CLASSIC_TOKEN], ["one-use", ONE_USE_TOKEN]])("keeps the signed-out guest’s %s invite on the only way to join", async (_kind, token) => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${token}`);
    expect(joinButton()?.textContent).toBe("Sign in to join");
    expect(host.querySelectorAll("a,button")).toHaveLength(1);
    expect(await tapAccountDoor()).toEqual([`/login?from=${encodeURIComponent(`/plan/${PLAN}`)}`]);
    expect(window.location.hash).toBe(`#invite=${token}`);
    expect(seams.joins).toEqual([]);
  });

  it("opens the join form for a host's private one-use invite and sends that exact token", async () => {
    await openCrew(`#invite=${ONE_USE_TOKEN}`);

    expect(host.textContent).not.toContain(MALFORMED_LINE);
    expect(host.querySelector("input")).toBeNull();

    await join();

    expect(seams.joins).toEqual([
      { url: `/api/plans/${PLAN}/join`, body: { inviteToken: ONE_USE_TOKEN } },
    ]);
    expect(seams.writeCapability).toHaveBeenCalledWith(PLAN, {
      token: "guest-token",
      collaborationAuthorized: true,
      role: "guest",
    });
    expect(window.location.hash).toBe("");
  });

  it.each([
    ["signed out", null, null, "Sign in to join"],
    ["signed in with no handle", "user-new", null, "Choose a handle to join"],
  ])("sends a guest who is %s to the account door before any join", async (_label, userId, handle, door) => {
    seams.account.userId = userId;
    seams.account.handle = handle;
    await openCrew(`#invite=${CLASSIC_TOKEN}`);

    expect(joinButton()?.textContent).toBe(door);
    expect(seams.joins).toEqual([]);
  });

  it.each([
    ["signed out", null, null, "/login?from="],
    ["signed in with no handle", "user-new", null, "/u/you?returnTo="],
  ])("keeps a one-use invite on the device when a guest who is %s takes the account door", async (_label, userId, handle, door) => {
    seams.account.userId = userId;
    seams.account.handle = handle;
    await openCrew(`#invite=${ONE_USE_TOKEN}`);

    const assigned = await tapAccountDoor();

    expect(assigned).toEqual([`${door}${encodeURIComponent(`/plan/${PLAN}`)}`]);
    expect(assigned[0]).not.toContain(ONE_USE_TOKEN);
    expect(decodeURIComponent(assigned[0]!)).not.toContain(ONE_USE_TOKEN);
    expect(seams.joins).toEqual([]);
  });

  it.each([
    ["signed out", null, null],
    ["signed in with no handle", "user-new", null],
  ])("warns a guest who is %s when the invite cannot be saved", async (_label, userId, handle) => {
    seams.account.userId = userId;
    seams.account.handle = handle;
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      expect(await tapAccountDoor()).toEqual([]);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("open the invite link again");
      expect(seams.joins).toEqual([]);
    } finally {
      blocked.mockRestore();
    }
  });

  it("keeps the held invite through a lost connection and releases it only after the guest joins", async () => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await tapAccountDoor();

    seams.account.userId = "user-priya";
    seams.account.handle = "priya";
    await remount("");

    expect(host.textContent).not.toContain(NO_LINK_LINE);
    expect(joinButton()?.textContent).toBe("🍻 Join");
    seams.joinAnswer = () => { throw new TypeError("Failed to fetch"); };
    await join();
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/connection.*tap.*again/i);
    expect(host.querySelectorAll(".planCrew__join")).toHaveLength(1);
    expect(joinButton()?.disabled).toBe(false);
    expect(seams.writeCapability).not.toHaveBeenCalled();

    await remount("");
    seams.joinAnswer = null;
    await join();

    expect(seams.joins).toEqual([
      { url: `/api/plans/${PLAN}/join`, body: { inviteToken: ONE_USE_TOKEN } },
      { url: `/api/plans/${PLAN}/join`, body: { inviteToken: ONE_USE_TOKEN } },
    ]);
    await remount("");
    expect(host.textContent).toContain(NO_LINK_LINE);
    expect(joinButton()).toBeNull();
  });

  it("lets a held invite go when the server refuses it for good", async () => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${CLASSIC_TOKEN}`);
    await tapAccountDoor();

    seams.account.userId = "user-priya";
    seams.account.handle = "priya";
    seams.joinAnswer = () => Response.json(
      { error: "That invite link isn't valid for this Plan.", code: "PLAN_INVITE_INVALID" },
      { status: 403 },
    );
    await remount("");
    await join();

    expect(seams.joins).toHaveLength(1);
    await remount("");
    expect(host.textContent).toContain(NO_LINK_LINE);
  });

  it("only offers Retry while checking an existing member's place on the plan", async () => {
    vi.mocked(restorePlanCapability).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await openCrew("");

    expect(host.textContent).toContain("Only friends on the plan can see the route.");
    expect(host.textContent).not.toMatch(/host|new link|failed to fetch/i);
    const buttons = host.querySelectorAll("button");
    expect([...buttons].map((button) => button.textContent)).toEqual(["Retry"]);
    await act(async () => buttons[0]!.click());
    await vi.waitFor(() => expect(host.textContent).toContain(NO_LINK_LINE));
    expect(joinButton()).toBeNull();
    expect(seams.joins).toEqual([]);
  });

  it("keeps the invite and a plain retry after a network failure", async () => {
    seams.joinAnswer = () => { throw new TypeError("Failed to fetch"); };
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await join();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("The connection dropped. Tap Join again.");
    expect(window.location.hash).toBe(`#invite=${ONE_USE_TOKEN}`);
    expect(joinButton()?.disabled).toBe(false);
    seams.joinAnswer = null;
    await join();
    expect(seams.writeCapability).toHaveBeenCalledOnce();
  });

  it("stops offering an expired invite and says what to do next, also on the next visit", async () => {
    seams.joinAnswer = () => Response.json(
      { error: "That has expired. Open the plan again.", code: "PLAN_COLLAB_EXPIRED" },
      { status: 410 },
    );
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await join();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("This invite has expired.");
    expect(host.querySelector("button")?.textContent).toBe("Ask for a new link");
    expect(host.textContent).not.toContain(NO_LINK_LINE);
    expect(host.querySelector(".invitePreview a, .invitePreview button")).toBeNull();
    expect(host.querySelector(".invitePreview")?.textContent).not.toContain("invited you out");
    expect(host.textContent).not.toContain("need an account");
    expect(seams.writeCapability).not.toHaveBeenCalled();
    expect(joinButton()).toBeNull();
    expect(window.location.hash).toBe("");

    await remount(window.location.hash);
    expect(joinButton()).toBeNull();
    expect(host.querySelector(".invitePreview a, .invitePreview button")).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();

    seams.joinAnswer = null;
    await openCrew(`#invite=${"4e".repeat(32)}`);
    await act(async () => window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(joinButton()?.textContent).toBe("🍻 Join");
    expect(host.querySelectorAll(".planCrew__join")).toHaveLength(1);
    expect(host.textContent).not.toContain("need an account");
  });

  it("keeps a newer invite that arrives before the refusal of the old one", async () => {
    let refuse: () => void = () => undefined;
    const refused = new Promise<void>((resolve) => { refuse = resolve; });
    seams.joinAnswer = async () => {
      await refused;
      return Response.json({ error: "That has expired.", code: "PLAN_COLLAB_EXPIRED" }, { status: 410 });
    };
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await join();
    const fresh = `#invite=${"4e".repeat(32)}`;
    window.history.replaceState(null, "", fresh);
    await act(async () => window.dispatchEvent(new HashChangeEvent("hashchange")));
    await act(async () => refuse());

    expect(window.location.hash).toBe(fresh);
    expect(host.textContent).not.toContain("This invite has expired.");
    await vi.waitFor(() => expect(joinButton()?.textContent).toBe("🍻 Join"));
  });

  it("keeps the join on offer when the crew is full, because a place can open", async () => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await tapAccountDoor();

    seams.account.userId = "user-priya";
    seams.account.handle = "priya";
    seams.joinAnswer = () => Response.json({ error: "This Plan's crew is full.", code: "PLAN_CREW_FULL" }, { status: 409 });
    await remount("");
    await join();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("This Plan's crew is full.");

    await remount("");
    expect(joinButton()?.textContent).toBe("🍻 Join");
  });

  it("keeps a held invite through a refusal that asks for the account first", async () => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${CLASSIC_TOKEN}`);
    await tapAccountDoor();

    seams.account.userId = "user-priya";
    seams.account.handle = "priya";
    seams.joinAnswer = () => Response.json({ error: "Choose a handle.", code: "HANDLE_REQUIRED" }, { status: 403 });
    await remount("");
    await join();

    await remount("");
    expect(joinButton()?.textContent).toBe("🍻 Join");
  });

  it("forgets a held invite when the account signs out", async () => {
    seams.account.userId = null;
    seams.account.handle = null;
    await openCrew(`#invite=${CLASSIC_TOKEN}`);
    await tapAccountDoor();

    localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-priya");
    releaseDeviceAccountOwner(localStorage, sessionStorage);
    await remount("");

    expect(host.textContent).toContain(NO_LINK_LINE);
    expect(joinButton()).toBeNull();
  });

  it("never offers a join held by one account to the next account on this tab", async () => {
    seams.account.userId = "user-new";
    seams.account.handle = null;
    await openCrew(`#invite=${ONE_USE_TOKEN}`);
    await tapAccountDoor();

    seams.account.userId = "user-other";
    seams.account.handle = "other";
    await remount("");

    expect(host.textContent).toContain(NO_LINK_LINE);
    expect(joinButton()).toBeNull();
    expect(seams.joins).toEqual([]);
  });

  it.each([
    ["a word", "not-an-invite"],
    ["63 hex characters", "3f".repeat(31) + "3"],
    ["66 hex characters", "ab".repeat(33)],
  ])("refuses a link carrying %s and shows no form", async (_label, token) => {
    await openCrew(`#invite=${token}`);

    expect(host.textContent).toContain(MALFORMED_LINE);
    expect(host.querySelector("button")?.textContent).toBe("Ask for a new link");
    expect(host.querySelector(".invitePreview a, .invitePreview button")).toBeNull();
    expect(joinButton()).toBeNull();
    expect(seams.joins).toEqual([]);
  });

  it("asks for the host's link when the address carries none", async () => {
    await openCrew("");

    expect(host.textContent).toContain(NO_LINK_LINE);
    expect(host.textContent).not.toContain(MALFORMED_LINE);
    expect(host.querySelector(".invitePreview")?.textContent).toContain("Sam is planning a night out");
    expect(joinButton()).toBeNull();
  });
});

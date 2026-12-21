// @vitest-environment jsdom

import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));

vi.mock("@/lib/analytics", () => ({ trackEvent: analytics.trackEvent }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: { id: "host" }, providerAuthState: "authenticated" }),
}));
vi.mock("@/lib/planInviteTokenClient", async (original) => ({
  ...await original<typeof import("@/lib/planInviteTokenClient")>(),
  refreshPlanInviteToken: async () => "693fb655a1c34e7d8b0f2a1c4d5e6f70",
}));

import ShareBar from "@/components/share/ShareBar";
import { PlanInviteShareBar } from "@/components/plan/PlanVibe";
import LastCrewInvite from "@/components/plan/LastCrewInvite";
import PlanCollaborationPanel from "@/components/plan/PlanCollaborationPanel";
import CrawlAdmissionSettings from "@/app/social/crews/[crewId]/CrawlAdmissionSettings";
import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, LAST_CREW_STORAGE_KEY, readTabOwnedAskPlanDraft, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { writeAskPlanDraft } from "@/lib/conciergeAskClient";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { readLastCrew, rememberLastCrew, subscribeLastCrew } from "@/lib/lastCrew";
import { clearPlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { planActionDefersHandleClaim, preparePlanActionReturn, restoreGuestPlanAfterSignIn, takeGuestPlanForSignIn } from "@/lib/planSignIn";

let container: HTMLDivElement;
let root: Root;

async function render(url: string): Promise<void> {
  await act(async () => {
    root.render(createElement(ShareBar, { url, title: "A night out" }));
  });
}

async function copyLink(): Promise<void> {
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[aria-label="Copy link"], button[aria-label="Link copied"]')?.click();
    await Promise.resolve();
  });
}

function sharedSurfaces(): unknown[] {
  return analytics.trackEvent.mock.calls
    .filter(([name]) => name === "content_shared")
    .map(([, props]) => (props as { surface: string }).surface);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  analytics.trackEvent.mockReset();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ShareBar emitted links", () => {
  it("uses the production origin for both anchors, copy, and native share", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://pubmaxxing.com");
    const previousShare = Object.getOwnPropertyDescriptor(navigator, "share");
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    try {
      await render("/plan/abc?vibe=quiet-pint#invite=token");
      const expected = "https://pubmaxxing.com/plan/abc?vibe=quiet-pint#invite=token";
      const whatsapp = new URL(container.querySelector<HTMLAnchorElement>('a[aria-label="Share on WhatsApp"]')!.href);
      const tweet = new URL(container.querySelector<HTMLAnchorElement>('a[aria-label="Share on X"]')!.href);
      expect(whatsapp.searchParams.get("text")).toBe(`A night out ${expected}`);
      expect(tweet.searchParams.get("url")).toBe(expected);
      await copyLink();
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expected);
      await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Share to another app"]')!.click(); });
      expect(share).toHaveBeenCalledWith({ title: "A night out", text: "A night out", url: expected });
    } finally {
      if (previousShare) Object.defineProperty(navigator, "share", previousShare);
      else Reflect.deleteProperty(navigator, "share");
      vi.unstubAllEnvs();
    }
  });

  it("emits absolute invite URLs during SSR and after mounting", async () => {
    const path = "/plan/abc?vibe=date-night#invite=secret-token";
    const server = document.createElement("div");
    server.innerHTML = renderToStaticMarkup(createElement(ShareBar, { url: path, title: "A night out" }));
    const assertLinks = (element: HTMLDivElement, expected: string) => {
      const whatsapp = new URL(element.querySelector<HTMLAnchorElement>('a[aria-label="Share on WhatsApp"]')!.href);
      const tweet = new URL(element.querySelector<HTMLAnchorElement>('a[aria-label="Share on X"]')!.href);
      expect(whatsapp.searchParams.get("text")).toBe(`A night out ${expected}`);
      expect(tweet.searchParams.get("url")).toBe(expected);
    };
    assertLinks(server, "https://pubmaxxing.com/plan/abc?vibe=date-night#invite=secret-token");
    await render(path);
    assertLinks(container, `${window.location.origin}${path}`);
    await copyLink();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}${path}`);
  });
});

describe("ShareBar content_shared surface", () => {
  it.each([
    ["/plan/abc?invite=tok", "plan"],
    ["/plan/abc/recap", "recap"],
    ["/recap/story-1", "recap"],
    ["/crawls/soho-classic", "poster"],
    ["/tonight", "tonight"],
    ["/p/drop-1", "other"],
    ["https://pubmaxxing.com/historic/the-lamb", "other"],
  ])("labels %s as %s", async (url, surface) => {
    await render(url);
    await copyLink();
    expect(analytics.trackEvent).toHaveBeenCalledWith("content_shared", { channel: "copy", surface });
  });

  it("reports the current url after a re-render with a new link", async () => {
    await render("/plan/abc");
    await copyLink();
    await render("/plan/abc/recap");
    await copyLink();
    expect(sharedSurfaces()).toEqual(["plan", "recap"]);
  });
});

describe("ShareBar copied flash", () => {
  afterEach(() => vi.useRealTimers());

  it("leaves no reset timer running once the bar unmounts", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render("/plan/abc");
    await copyLink();
    expect(container.querySelector('button[aria-label="Link copied"]')).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the first successful Plan invite releases handle deferral", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    preparePlanActionReturn(localStorage, sessionStorage, new URL("https://pubmaxxing.com/plan/6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e"));
    restoreGuestPlanAfterSignIn(takeGuestPlanForSignIn(localStorage, sessionStorage), localStorage, sessionStorage, "host");
    Object.defineProperty(navigator, "share", { configurable: true, value: vi.fn().mockResolvedValue(undefined) });
    await act(async () => root.render(createElement(PlanInviteShareBar, {
      planId: "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e",
      title: "A night out",
      text: "Join us",
      initialVibeSlug: null,
      inviteToken: "693fb655a1c34e7d8b0f2a1c4d5e6f70",
    })));
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(true);
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "share");
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it.each([
    ["Copy link", "copy"],
    ["Share to another app", "native"],
    ["Share on WhatsApp", "whatsapp"],
    ["Share on X", "x"],
  ])("releases deferral after %s succeeds", async (label, channel) => {
    vi.spyOn(window, "open").mockReturnValue({ opener: window } as Window);
    await act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(false);
    expect(analytics.trackEvent).toHaveBeenCalledWith("plan_invite_sent", { channel });
  });

  it.each(["cancelled native", "failed copy", "blocked WhatsApp"])("keeps deferral after %s", async (failure) => {
    let label: string;
    if (failure === "cancelled native") {
      vi.mocked(navigator.share).mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
      label = "Share to another app";
    } else if (failure === "failed copy") {
      vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("Unavailable"));
      label = "Copy link";
    } else {
      vi.spyOn(window, "open").mockReturnValue(null);
      label = "Share on WhatsApp";
    }
    await act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(true);
    expect(analytics.trackEvent).not.toHaveBeenCalledWith("plan_invite_sent", expect.anything());
  });
});

describe("other saved Plan invite handoffs", () => {
  const planId = "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e";

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    preparePlanActionReturn(localStorage, sessionStorage, new URL(`https://pubmaxxing.com/plan/${planId}`));
    bindDeviceAccountOwner("host", localStorage, sessionStorage);
    setProviderIdentity("supabase", "host");
    writePlanCapability(planId, { token: "host-seat", collaborationAuthorized: true, role: "host" });
  });

  afterEach(() => {
    act(() => {
      clearPlanCapability(planId);
      setProviderIdentity("supabase", null);
    });
    localStorage.clear();
    sessionStorage.clear();
    Reflect.deleteProperty(navigator, "share");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("refreshes only crew readers when the roster changes", () => {
    const identity = vi.fn();
    const roster = vi.fn();
    const stopIdentity = subscribeDeviceIdentity(identity);
    const stopRoster = subscribeLastCrew(roster);
    try {
      rememberLastCrew(["Sam", "Alex"], "previous-plan", "host");
      const original = readLastCrew();
      const write = vi.spyOn(Storage.prototype, "setItem");
      rememberLastCrew(["Sam", "Alex"], "previous-plan", "host");
      expect(write).not.toHaveBeenCalled();
      expect(readLastCrew()).toBe(original);
      expect(roster).toHaveBeenCalledTimes(1);
      localStorage.removeItem(LAST_CREW_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: LAST_CREW_STORAGE_KEY }));
      expect(roster).toHaveBeenCalledTimes(2);
      expect(identity).not.toHaveBeenCalled();
    } finally {
      stopIdentity();
      stopRoster();
    }
  });

  it("holds the Pal request while another tab has changed the account", () => {
    const draft = { query: "Friday", stopIds: [], stopNames: [], createdAt: new Date().toISOString() };
    writeAskPlanDraft(draft, "host");
    const original = sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY);
    expect(original).toContain("Friday");
    localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "next-host");
    expect(readTabOwnedAskPlanDraft(sessionStorage, "host")).toEqual({ raw: null, held: true });
    writeAskPlanDraft({ ...draft, query: "Saturday" }, "host");
    expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBe(original);
  });

  it("refuses crew reads and writes until this tab belongs to the current host", () => {
    bindDeviceAccountOwner("old-host", localStorage, sessionStorage);
    localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "host");
    localStorage.setItem(LAST_CREW_STORAGE_KEY, JSON.stringify({ ownerId: "host", names: ["Sam", "Alex"] }));
    expect(readLastCrew()).toBeNull();
    expect(rememberLastCrew(["Sam", "Jo"], "new-plan", "host")).toBeNull();
    bindDeviceAccountOwner("host", localStorage, sessionStorage);
    expect(readLastCrew()?.names).toEqual(["Sam", "Alex"]);
  });

  it("hides a previous host’s crew after an account switch, even if another tab restores the old record", async () => {
    rememberLastCrew(["Sam", "Alex"], "previous-plan", "host");
    const previous = localStorage.getItem(LAST_CREW_STORAGE_KEY)!;
    await act(async () => root.render(createElement(LastCrewInvite, { planId, planTitle: "Friday sorted" })));
    expect(container.textContent).toContain("Sam, Alex");
    act(() => { setProviderIdentity("supabase", "next-host"); });
    expect(container.textContent).not.toContain("Sam, Alex");
    bindDeviceAccountOwner("next-host", localStorage, sessionStorage);
    expect(localStorage.getItem(LAST_CREW_STORAGE_KEY)).toBeNull();
    localStorage.setItem(LAST_CREW_STORAGE_KEY, previous);
    expect(readLastCrew()).toBeNull();
    localStorage.setItem(LAST_CREW_STORAGE_KEY, JSON.stringify({ names: ["Sam", "Alex"] }));
    expect(readLastCrew()).toBeNull();
  });

  it.each(["native", "whatsapp", "copy", "cancelled", "failed copy"])("settles the usual-lot invite only after a successful %s handoff", async (outcome) => {
    rememberLastCrew(["Karan", "Amy"], "previous-plan", "host");
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: outcome === "native" ? vi.fn().mockResolvedValue(undefined)
        : outcome === "cancelled" ? vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError"))
          : undefined,
    });
    vi.spyOn(window, "open").mockReturnValue(outcome === "whatsapp" ? { opener: window } as Window : null);
    if (outcome === "failed copy") vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("Unavailable"));
    await act(async () => root.render(createElement(LastCrewInvite, { planId, planTitle: "Friday sorted" })));
    await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(["cancelled", "failed copy"].includes(outcome));
    expect(container.textContent).toContain("Karan, Amy");
    const sent = outcome === "native" || outcome === "cancelled"
      ? vi.mocked(navigator.share).mock.calls[0]?.[0]?.text
      : outcome === "whatsapp"
        ? new URL(String(vi.mocked(window.open).mock.calls[0]?.[0])).searchParams.get("text")
        : vi.mocked(navigator.clipboard.writeText).mock.calls[0]?.[0];
    expect(sent).toContain("/invite/693fb655a1c34e7d8b0f2a1c4d5e6f70");
    expect(sent).not.toMatch(/Karan|Amy/);
  });

  it.each([true, false])("settles a private invite only when copying succeeds: %s", async (success) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_input, init) => Response.json(init?.method === "POST"
      ? { token: "private-one-use", invite: { id: "private-invite" } }
      : { memberId: "", invites: [], constraints: [], proposals: [], votes: [] })));
    if (!success) vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("Unavailable"));
    await act(async () => root.render(createElement(PlanCollaborationPanel, {
      planId, memberToken: "host-seat", isHost: true, draftStops: [], routeRevision: 1,
      canPropose: false, onProposalCreated: () => undefined,
    })));
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Create private invite")!.click());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/plan/${planId}#invite=private-one-use`);
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(!success);
  });

  it.each([true, false])("settles the crawl settings invite only when copying succeeds: %s", async (success) => {
    if (!success) vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("Unavailable"));
    await act(async () => root.render(createElement(CrawlAdmissionSettings, {
      planId, busy: false, onSave: () => undefined,
      settings: { acceptsRequests: true, capacity: 6, shareToken: "693fb655a1c34e7d8b0f2a1c4d5e6f70" },
    })));
    await act(async () => [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Copy crawl link")!.click());
    expect(planActionDefersHandleClaim(sessionStorage, "host")).toBe(!success);
  });
});

describe("ShareBar intent shares", () => {
  // Per the HTML spec, window.open returns null whenever "noopener" is in the
  // features, and only a blocked popup returns null otherwise.
  function stubWindowOpen(blocked: boolean) {
    const popup = { opener: window as unknown };
    return vi.spyOn(window, "open").mockImplementation((_url, _target, features) => {
      if (blocked || String(features ?? "").includes("noopener")) return null;
      return popup as unknown as Window;
    });
  }

  async function clickShare(label: string): Promise<void> {
    await act(async () => {
      container.querySelector<HTMLAnchorElement>(`a[aria-label="${label}"]`)?.click();
    });
  }

  function status(): string {
    return container.querySelector('[role="status"]')?.textContent ?? "";
  }

  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["Share on X", "x"],
    ["Share on WhatsApp", "whatsapp"],
  ])("%s records content_shared and severs the opener", async (label, channel) => {
    const open = stubWindowOpen(false);
    await render("/plan/abc");
    await clickShare(label);
    expect(analytics.trackEvent).toHaveBeenCalledWith("content_shared", { channel, surface: "plan" });
    expect(status()).toBe("");
    expect(open.mock.results[0]?.value).toMatchObject({ opener: null });
  });

  it("reports a blocked popup without recording a share", async () => {
    stubWindowOpen(true);
    await render("/plan/abc");
    await clickShare("Share on X");
    expect(sharedSurfaces()).toEqual([]);
    expect(status()).toBe("Could not open sharing app. Try again.");
  });
});

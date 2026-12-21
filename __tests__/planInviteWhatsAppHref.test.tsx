// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://pubmaxxing.com/plan/6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e" }

// Astra plan lane 1.7. The click path absolutised the crew-join URL, but the
// Send on WhatsApp anchor still carried the relative one, so a long-press,
// "Copy link" or a reader with pop-ups blocked sent "/plan/<id>#invite=..."
// with no host. Both paths now carry the site origin, and never a viewer
// coordinate.

import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const viewer = vi.hoisted(() => ({
  user: { id: "host" } as { id: string } | null,
  state: "signed-out" as "signed-out" | "authenticated" | "unresolved" | "unavailable",
  socialProviders: { google: false, apple: false, microsoft: false },
  push: vi.fn(),
}));
vi.mock("@/lib/planSignIn", async (original) => ({ ...await original<typeof import("@/lib/planSignIn")>(), openPlanSignIn: viewer.push }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: viewer.user, loading: false, providerAuthState: viewer.state, socialProviders: viewer.socialProviders }) }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: viewer.user, loading: false, providerAuthState: viewer.state, socialProviders: viewer.socialProviders }) }));
vi.mock("next/dynamic", () => ({
  default: () => ({ children, title }: { children: ReactNode; title: string }) => createElement("section", { role: "dialog", "aria-label": title }, children),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/openExternalTab", async (original) => ({
  openExternalTab: vi.fn((await original<typeof import("@/lib/openExternalTab")>()).openExternalTab),
}));

const PLAN = "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e";
const TOKEN = "693fb655a1c34e7d8b0f2a1c4d5e6f70";

vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init),
  parsePlanCapabilitySnapshot: () => ({
    token: "member-token",
    collaborationAuthorized: true,
    role: "host",
  }),
  planCapabilityEvent: (planId: string) => `pubmax:plan-capability:${planId}`,
  readPlanCapabilitySnapshot: () => "member-token|1|host",
  restorePlanCapability: vi.fn().mockResolvedValue(undefined),
}));

import { clearPlanInviteToken, refreshPlanInviteToken, readPlanInviteTokenSnapshot, writePlanInviteToken } from "@/lib/planInviteTokenClient";

vi.mock("@/components/plan/PlanVibe", () => ({
  PlanInviteShareBar: () => null,
}));

vi.mock("@/components/plan/PlanHostInviteLink", () => ({
  default: () => null,
  INVITE_TOKEN_MISSING_LINE: "missing",
  INVITE_TOKEN_UNAVAILABLE_LINE: "unavailable",
  NOT_IN_CREW_LINE: "not in crew",
}));

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import PlanInviteNextStep from "@/components/plan/PlanInviteNextStep";
import { MemberPlanProvider } from "@/components/plan/useMemberPlanForShare";
import { trackEvent } from "@/lib/analytics";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { openExternalTab } from "@/lib/openExternalTab";
import { usePlanActionSignIn } from "@/components/plan/PlanActionSignIn";
import { addLinkAwareDestination } from "@/lib/addLink";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";

let root: Root;
let container: HTMLDivElement;

async function renderShare() {
  await act(async () => {
    root.render(createElement(PlanInviteNextStep, {
      planId: PLAN,
      title: "Friday sorted",
      text: "Friday sorted",
      initialVibeSlug: null,
    }));
  });
}

function sharedPayload(href: string): string {
  const url = new URL(href);
  expect(url.origin).toBe("https://wa.me");
  return url.searchParams.get("text") ?? "";
}

beforeEach(async () => {
  viewer.user = { id: "host" };
  viewer.state = "signed-out";
  viewer.socialProviders = { google: false, apple: false, microsoft: false };
  window.history.replaceState({}, "", `/plan/${PLAN}#share`);
  localStorage.clear();
  sessionStorage.clear();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  writePlanInviteToken(PLAN, TOKEN);
  await renderShare();
});

afterEach(async () => {
  await act(async () => root.unmount());
  clearPlanInviteToken(PLAN);
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Send on WhatsApp carries the absolute invite page URL", () => {
  it("opens sign-in when the host session expires on the sharing page", async () => {
    bindDeviceAccountOwner("host", localStorage, sessionStorage);
    viewer.socialProviders = { google: true, apple: false, microsoft: false };
    viewer.user = null;
    viewer.state = "unavailable";
    await renderShare();
    await act(async () => container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.click());
    expect(container.querySelector('[role="dialog"][aria-label="Sign in to send"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Still checking your sign-in");
  });

  it("keeps sign-in blocked when the retained owner changes", async () => {
    bindDeviceAccountOwner("other", localStorage, sessionStorage);
    viewer.user = null;
    viewer.state = "unavailable";
    await renderShare();
    await act(async () => container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Still checking your sign-in");
  });

  it("accepts an authenticated Clerk session without a Supabase user", async () => {
    viewer.user = null;
    viewer.state = "authenticated";
    await act(async () => root.render(createElement(PlanInviteNextStep, { planId: PLAN, title: "Friday sorted", text: "Friday sorted", initialVibeSlug: null })));
    const open = vi.fn().mockReturnValue({} as Window);
    vi.stubGlobal("open", open);
    expect(container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.href).toContain("https://wa.me/");
    act(() => container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(open).toHaveBeenCalledTimes(1);
    expect(viewer.push).not.toHaveBeenCalled();
  });
  it.each(["signin", "signup", "claim"])("resumes a guest's Send in the same tab once after %s", async (door) => {
    viewer.user = null;
    await act(async () => root.render(createElement(PlanInviteNextStep, { planId: PLAN, title: "Friday sorted", text: "Friday sorted", initialVibeSlug: null })));
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!;
    expect(anchor.href).toContain("/login?from=");
    act(() => anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(open).not.toHaveBeenCalled();
    expect(viewer.push).toHaveBeenCalledWith(expect.stringContaining("/login?from="));
    const login = new URL(viewer.push.mock.lastCall?.[0] ?? "/", location.origin);
    const from = login.searchParams.get("from")!;
    const returnTo = door === "claim"
      ? accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(from)}`)!
      : addLinkAwareDestination(door as "signin" | "signup", from, "/u/you");
    vi.mocked(openExternalTab).mockReturnValueOnce(true);
    viewer.user = { id: "host" };
    bindDeviceAccountOwner(viewer.user.id, localStorage, sessionStorage);
    window.history.replaceState({}, "", returnTo);
    await renderShare();
    window.history.replaceState({}, "", returnTo);
    await renderShare();
    expect(openExternalTab).toHaveBeenCalledExactlyOnceWith(
      `https://wa.me/?text=${encodeURIComponent(`Friday sorted https://pubmaxxing.com/invite/${TOKEN}`)}`,
      "_self",
    );
    expect(open).not.toHaveBeenCalled();
  });
  it("puts the site origin and the /invite page in the anchor href, not a bare /plan path", () => {
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp");
    expect(anchor).not.toBeNull();

    const payload = sharedPayload(anchor!.href);
    expect(payload).toContain(`https://pubmaxxing.com/invite/${TOKEN}`);
    expect(payload).not.toMatch(/(^|\s)\/plan\//);
    expect(payload.startsWith("Friday sorted ")).toBe(true);
  });

  it("opens the same absolute URL on click", () => {
    const open = vi.fn().mockReturnValue({} as Window);
    vi.stubGlobal("open", open);

    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp");
    act(() => {
      anchor!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(open).toHaveBeenCalledTimes(1);
    const payload = sharedPayload(String(open.mock.calls[0]?.[0]));
    expect(payload).toContain(`https://pubmaxxing.com/invite/${TOKEN}`);
  });

  it("never carries a viewer coordinate in the share URL", () => {
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp");
    const payload = sharedPayload(anchor!.href);
    expect(payload).not.toMatch(/lat=|lng=|lon=|near=/);
  });
});

function SignInFixture() {
  const { requireAccount, dialog } = usePlanActionSignIn("save", () => {});
  return createElement(Fragment, null, createElement("button", { onClick: requireAccount }, "Save fixture"), dialog);
}

describe("the open Plan sign-in dialog follows the viewer session", () => {
  it.each(["unresolved", "unavailable", "authenticated"] as const)("hides the dialog when the session becomes %s", async (state) => {
    viewer.user = null;
    viewer.socialProviders = { google: true, apple: true, microsoft: false };
    await act(async () => root.render(createElement(SignInFixture)));
    await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect([...container.querySelectorAll('[role="dialog"] button[aria-label]')].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Continue with Google", "Continue with Apple"]);
    viewer.state = state;
    await act(async () => root.render(createElement(SignInFixture)));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});

// window.open as the HTML spec has it: a "noopener" feature opens the tab and
// returns null. The mock above answers a window whatever it is given, which is
// how every WhatsApp invite told its host "Could not open WhatsApp" and sent no
// plan_invite_sent without a test noticing.
function specWindowOpen() {
  return vi.fn((_url?: string, _target?: string, features?: string) => (
    features?.includes("noopener") ? null : ({ opener: window } as unknown as Window)
  ));
}

describe("a WhatsApp invite that opened is counted, and is not reported as failing", () => {
  it("sends plan_invite_sent and shows no error when the tab opens", () => {
    vi.stubGlobal("open", specWindowOpen());
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp");
    act(() => {
      anchor!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(trackEvent).toHaveBeenCalledWith("plan_invite_sent", { channel: "whatsapp" });
    expect(container.querySelector(".planInviteNext__error")).toBeNull();
  });

  it("still says so, and counts nothing, when a blocker really ate the tab", () => {
    vi.stubGlobal("open", vi.fn().mockReturnValue(null));
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp");
    act(() => {
      anchor!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(trackEvent).not.toHaveBeenCalledWith("plan_invite_sent", expect.anything());
    expect(container.querySelector(".planInviteNext__error")?.textContent).toContain("Could not open WhatsApp");
  });
});


it("includes the day only after a member Plan read succeeds", async () => {
  viewer.state = "authenticated";
  await act(async () => root.unmount());
  root = createRoot(container);
  writePlanInviteToken(PLAN, TOKEN);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ plan: { id: PLAN, startTime: "2026-07-24T19:00:00Z" }, stops: [] }), { status: 200 })));
  await act(async () => root.render(createElement(MemberPlanProvider, { planId: PLAN }, createElement(PlanInviteNextStep, { planId: PLAN, title: "Night", text: "A night out · 20:00 · 2 stops. Can you make it?", startClock: "20:00", initialVibeSlug: null }))));
  const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!;
  expect(sharedPayload(anchor.href)).toContain("Fri 24 Jul at 20:00");
});

it("drops a delayed invite read when the sharing page closes", async () => {
  const reply = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(reply.promise));
  const pending = refreshPlanInviteToken(PLAN);
  await act(async () => { root.render(null); });
  reply.resolve(Response.json({ inviteToken: TOKEN }));
  await expect(pending).resolves.toBeNull();
  expect(readPlanInviteTokenSnapshot(PLAN)).toBe("unknown|");
});

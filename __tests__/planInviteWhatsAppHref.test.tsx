// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://pubmaxxing.com/plan/6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e" }

// Astra plan lane 1.7. The click path absolutised the crew-join URL, but the
// Send on WhatsApp anchor still carried the relative one, so a long-press,
// "Copy link" or a reader with pop-ups blocked sent "/plan/<id>#invite=..."
// with no host. Both paths now carry the site origin, and never a viewer
// coordinate.

import { act, createElement, Fragment, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const viewer = vi.hoisted(() => ({
  user: { id: "host" } as { id: string } | null,
  state: "signed-out" as "signed-out" | "authenticated" | "unresolved" | "unavailable",
  socialProviders: { google: false, apple: false, microsoft: false },
  accountRevision: 0,
  role: "host" as "host" | "guest",
  push: vi.fn(),
}));
vi.mock("@/lib/planSignIn", async (original) => ({ ...await original<typeof import("@/lib/planSignIn")>(), openPlanSignIn: viewer.push }));
const authMock = {
  user: () => viewer.user,
  loading: false,
  providerAuthState: () => viewer.state,
  socialProviders: () => viewer.socialProviders,
  accountRevision: () => viewer.accountRevision,
  signInWithApple: vi.fn(),
  signInWithGoogle: vi.fn(),
  cancelAuthAttempt: vi.fn(),
};
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: authMock.user(), handle: "host", loading: false, providerAuthState: authMock.providerAuthState(), socialProviders: authMock.socialProviders(), accountRevision: authMock.accountRevision(), signInWithApple: authMock.signInWithApple, signInWithGoogle: authMock.signInWithGoogle, cancelAuthAttempt: authMock.cancelAuthAttempt }) }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: authMock.user(), handle: "host", loading: false, providerAuthState: authMock.providerAuthState(), socialProviders: authMock.socialProviders(), accountRevision: authMock.accountRevision(), signInWithApple: authMock.signInWithApple, signInWithGoogle: authMock.signInWithGoogle, cancelAuthAttempt: authMock.cancelAuthAttempt }) }));
vi.mock("next/dynamic", () => ({
  default: () => (props: { children?: ReactNode; title?: string; url?: string; label?: string }) => props.url !== undefined
    ? createElement("svg", { role: "img", "aria-label": props.label })
    : createElement("section", { role: "dialog", "aria-label": props.title }, props.children),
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
const OTHER_PLAN = "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";

vi.mock("@/lib/planSessionCapability", () => ({
  PLAN_SESSION_RESTORE_TIMEOUT_MS: 5_000,
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init),
  parsePlanCapabilitySnapshot: () => ({
    token: "member-token",
    collaborationAuthorized: true,
    role: viewer.role,
  }),
  planCapabilityEvent: (planId: string) => `pubmax:plan-capability:${planId}`,
  planAccountClaimEvent: (planId: string) => `pubmax:plan-claim:${planId}`,
  readPlanCapabilitySnapshot: () => "member-token|1|host",
  restorePlanCapability: vi.fn().mockResolvedValue(undefined),
}));

import { clearPlanInviteToken, writePlanInviteToken } from "@/lib/planInviteTokenClient";

vi.mock("@/components/plan/PlanVibe", () => ({
  PlanInviteShareBar: () => null,
}));

vi.mock("@/components/plan/PlanHostInviteLink", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
  INVITE_TOKEN_MISSING_LINE: "missing",
  INVITE_TOKEN_UNAVAILABLE_LINE: "unavailable",
  NOT_IN_CREW_LINE: "not in crew",
}));

vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: (input: string, init?: RequestInit) => fetch(input, init),
  signedInActionFetch: (input: string, init?: RequestInit) => fetch(input, init),
}));

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import { MessageBody } from "@/components/messages/MessageThreadRead";
import PlanInviteNextStep from "@/components/plan/PlanInviteNextStep";
import { MemberPlanProvider } from "@/components/plan/useMemberPlanForShare";
import { trackEvent } from "@/lib/analytics";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { bindGuestPlanAsk, guestPlanAsked, noteGuestPlanSignIn } from "@/lib/guestPlanAsk";
import { keepGuestPlanAskedFor } from "@/lib/guestPlanClaim";
import { markGuestPlanShared, parseGuestPlans, readGuestPlansSnapshot, rememberGuestPlan } from "@/lib/guestPlanDevice";
import { noteLinkSignIn } from "@/lib/guestPlanProof";
import { openExternalTab } from "@/lib/openExternalTab";
import { ResumePlanAction, usePlanActionSignIn } from "@/components/plan/PlanActionSignIn";
import { addLinkAwareDestination } from "@/lib/addLink";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";

let root: Root;
let container: HTMLDivElement;

const friday = { title: "Friday sorted", stopCount: 2 };

async function renderShare() {
  await act(async () => {
    root.render(createElement(PlanInviteNextStep, {
      planId: PLAN,
      title: "Friday sorted",
      invite: friday,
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
  viewer.accountRevision = 0;
  viewer.role = "host";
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

it("keeps the server form when sign-in resolves before the share return hydrates", async () => {
  await act(async () => root.unmount());
  history.replaceState({}, "", `/plan/${PLAN}?resumePlanAction=elsewhere`);
  const onReturn = vi.fn();
  const form = createElement("form", null,
    createElement(ResumePlanAction, { ready: false, onReturn }),
    createElement("input"),
  );
  viewer.user = null;
  container.innerHTML = renderToString(form);
  const input = container.querySelector("input");
  viewer.user = { id: "host" };
  const onRecoverableError = vi.fn();
  await act(async () => { root = hydrateRoot(container, form, { onRecoverableError }); });

  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(container.querySelector("input")).toBe(input);
  expect(container.textContent).toContain("Back to plan");
  expect(onReturn).not.toHaveBeenCalled();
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
    expect(container.textContent).not.toContain("Still signing you in");
  });

  it("keeps sign-in blocked when the retained owner changes", async () => {
    bindDeviceAccountOwner("other", localStorage, sessionStorage);
    viewer.user = null;
    viewer.state = "unavailable";
    await renderShare();
    await act(async () => container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Still signing you in");
  });

  it("accepts an authenticated session whose user has not loaded yet", async () => {
    viewer.user = null;
    viewer.state = "authenticated";
    await act(async () => root.render(createElement(PlanInviteNextStep, { planId: PLAN, title: "Friday sorted", invite: friday, initialVibeSlug: null })));
    const open = vi.fn().mockReturnValue({} as Window);
    vi.stubGlobal("open", open);
    expect(container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.href).toContain("https://wa.me/");
    act(() => container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(open).toHaveBeenCalledTimes(1);
    expect(viewer.push).not.toHaveBeenCalled();
  });
  it("lets a host with no account send at once, and offers the account only after the link is out", async () => {
    viewer.user = null;
    rememberGuestPlan(PLAN);
    await renderShare();
    const open = vi.fn().mockReturnValue({} as Window);
    vi.stubGlobal("open", open);
    const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!;
    expect(sharedPayload(anchor.href)).toContain(`https://pubmaxxing.com/invite/${TOKEN}`);
    expect(container.querySelector(".planInviteNext__ask")).toBeNull();
    act(() => anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(open).toHaveBeenCalledTimes(1);
    expect(viewer.push).not.toHaveBeenCalled();
    expect(container.querySelector(".planInviteNext__ask a")?.getAttribute("href")).toBe(`/login?from=${encodeURIComponent(`/plan/${PLAN}`)}`);

    // "Not now" ends the ask for this Plan only.
    rememberGuestPlan(OTHER_PLAN);
    markGuestPlanShared(OTHER_PLAN);
    await act(async () => container.querySelector<HTMLButtonElement>(".planInviteNext__ask button")!.click());
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderShare();
    expect(container.querySelector(".planInviteNext__ask")).toBeNull();
    expect(parseGuestPlans(readGuestPlansSnapshot()).map((plan) => [plan.id, plan.later ?? false])).toEqual([[OTHER_PLAN, false], [PLAN, true]]);
  });
  it.each([
    ["an emailed link", () => void noteLinkSignIn(localStorage, "their-link", `e30.${btoa(JSON.stringify({ sub: "host" }))}.signature`)],
    ["the iPhone app's own sign-in", () => noteGuestPlanSignIn("their-link", "host")],
  ])("takes a Plan after %s only when its own line started that sign-in, and asks first for any other", async (_name, comeBack) => {
    viewer.user = null;
    for (const plan of [PLAN, OTHER_PLAN]) {
      rememberGuestPlan(plan);
      markGuestPlanShared(plan);
    }
    await renderShare();
    await act(async () => container.querySelector<HTMLAnchorElement>(".planInviteNext__ask a")!.click());
    // The person asks for an emailed link on the login that the line opened, and comes back through it.
    window.history.replaceState({}, "", `/login?from=${encodeURIComponent(`/plan/${PLAN}`)}`);
    bindGuestPlanAsk("their-link");
    // A sign-in that another login started proves nothing, and neither does this one for another account.
    noteGuestPlanSignIn("another-login", "host");
    expect(guestPlanAsked("host")?.proved).toBe(false);
    noteGuestPlanSignIn("their-link", "somebody-else");
    expect(guestPlanAsked("host")?.proved).toBe(false);
    comeBack();
    const claims: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "PUT") claims.push(input);
      return Response.json(init?.method === "PUT" ? { claimed: true, role: "host" } : {});
    }));
    viewer.user = { id: "host" };
    viewer.state = "authenticated";
    await keepGuestPlanAskedFor("host");
    expect(claims).toEqual([`/api/plans/${PLAN}/session`]);
    expect(parseGuestPlans(readGuestPlansSnapshot()).map((plan) => plan.id)).toEqual([OTHER_PLAN]);

    // The other Plan stays with this browser until its person asks, one tap on its own line.
    await act(async () => root.render(createElement(PlanInviteNextStep, { planId: OTHER_PLAN, title: "Sunday", invite: { title: "Sunday", stopCount: 1 }, initialVibeSlug: null })));
    expect(container.querySelector(".planInviteNext__ask")?.textContent).toContain("Save this plan to your account?");
    await act(async () => container.querySelector<HTMLButtonElement>(".planInviteNext__ask button")!.click());
    expect(claims).toEqual([`/api/plans/${PLAN}/session`, `/api/plans/${OTHER_PLAN}/session`]);
    expect(parseGuestPlans(readGuestPlansSnapshot())).toEqual([]);
  });
  it.each(["signin", "signup", "claim"])("resumes a crew guest's Send in the same tab once after %s", async (door) => {
    viewer.user = null;
    viewer.role = "guest";
    await act(async () => root.render(createElement(PlanInviteNextStep, { planId: PLAN, title: "Friday sorted", invite: friday, initialVibeSlug: null })));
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
      `https://wa.me/?text=${encodeURIComponent(`Friday sorted. 2 stops. Can you make it? https://pubmaxxing.com/invite/${TOKEN}`)}`,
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
    expect(payload.startsWith("Friday sorted. 2 stops. Can you make it? ")).toBe(true);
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
  const { requireAccount, dialog } = usePlanActionSignIn("send", () => {});
  return createElement(Fragment, null, createElement("button", { onClick: requireAccount }, "Send fixture"), dialog);
}

describe("the open Plan sign-in dialog follows the viewer session", () => {
  it.each(["unresolved", "unavailable", "authenticated"] as const)("hides the dialog when the session becomes %s", async (state) => {
    viewer.user = null;
    viewer.socialProviders = { google: true, apple: true, microsoft: false };
    await act(async () => root.render(createElement(SignInFixture)));
    await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect([...container.querySelectorAll('[role="dialog"] button[aria-label]')].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Continue with Apple", "Continue with Google"]);
    viewer.state = state;
    await act(async () => root.render(createElement(SignInFixture)));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});

// window.open as the HTML spec has it: a "noopener" feature opens the tab and
// returns null. The mock above answers a window whatever it is given, which is
// how every WhatsApp invite told its host "Couldn't open WhatsApp" and sent no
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
    expect(container.querySelector(".planInviteNext__error")?.textContent).toContain("Couldn't open WhatsApp");
  });
});

it("includes the day only after a member Plan read succeeds", async () => {
  viewer.state = "authenticated";
  await act(async () => root.unmount());
  root = createRoot(container);
  writePlanInviteToken(PLAN, TOKEN);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ plan: { id: PLAN, startTime: "2026-07-24T19:00:00Z" }, stops: [] }), { status: 200 })));
  await act(async () => root.render(createElement(MemberPlanProvider, { planId: PLAN }, createElement(PlanInviteNextStep, { planId: PLAN, title: "Night", invite: { title: "A night out", startClock: "20:00", stopCount: 2 }, initialVibeSlug: null }))));
  const anchor = container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!;
  expect(sharedPayload(anchor.href)).toContain("A night out on Fri 24 Jul at 20:00. 2 stops. Can you make it?");
});

it("asks again for the invite link when the signed-in viewer settles after the first read", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ inviteToken: TOKEN })));
  await act(async () => { clearPlanInviteToken(PLAN); });
  expect(container.textContent).toContain("Loading your invite…");
  viewer.accountRevision = 1;
  await renderShare();
  await act(async () => { await Promise.resolve(); });
  expect(fetch).toHaveBeenCalledOnce();
  expect(container.querySelector("a.planInviteNext__whatsapp")?.getAttribute("href")).toContain("https://wa.me/");
});

describe("inviting particular friends", () => {
  const night = { plan: { id: PLAN, title: "One quick pint", startTime: "2099-01-09T19:30:00Z", status: "draft" }, stops: [{ position: 0, venueId: "venue-1f5ygjb", venueName: "The Crown" }], crew: [], actions: [] };
  const sends: Array<{ other: string; body: string; clientMessageId: string }> = [];
  let voting = false;
  let failTom = true;
  let answer: (sent: { other: string; clientMessageId: string }) => Response;

  async function renderMember() {
    await act(async () => root.unmount());
    root = createRoot(container);
    writePlanInviteToken(PLAN, TOKEN);
    await act(async () => root.render(createElement(MemberPlanProvider, { planId: PLAN }, createElement(PlanInviteNextStep, { planId: PLAN, title: "Night", invite: { title: "Night", stopCount: 1 }, initialVibeSlug: null }))));
  }
  const press = async (name: string, messages = 0) => {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === name);
    expect(button, name).toBeDefined();
    const expected = sends.length + messages;
    await act(async () => {
      button!.click();
      if (messages) await vi.waitFor(() => expect(sends).toHaveLength(expected));
    });
  };

  beforeEach(() => {
    sends.length = 0;
    voting = false;
    failTom = true;
    answer = (sent) => sent.other === "tom" && failTom ? Response.json({}, { status: 503 }) : Response.json({}, { status: 201 });
    viewer.state = "authenticated";
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/shortlist?times=1")) return Response.json({
        startTime: night.plan.startTime, confirmed: false,
        poll: voting ? { question: "When?", options: [{ index: 0, label: night.plan.startTime, votes: 1 }], totalVotes: 1 } : null,
      });
      if (input.startsWith("/api/plans/")) return Response.json(night);
      if (input === "/api/messages?handle=host") return Response.json({ conversations: [
        { id: "group-a", kind: "group", title: "Friday", memberHandles: ["host", "maya", "tom"] },
        { id: "group-b", kind: "group", title: "Sunday", memberHandles: ["host", "maya", "zed"] },
      ] });
      if (input === "/api/summon") return Response.json({ mates: ["maya", "tom", "zed"] });
      if (input.endsWith("/rsvp")) return Response.json({ summary: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] } });
      const sent = JSON.parse(String(init?.body));
      sends.push(sent);
      return answer(sent);
    }));
  });

  it("sends nothing until the host presses Invite, and a retry reaches only the friend who was missed, under the same key", async () => {
    await renderMember();
    await press("Choose friends");
    await vi.waitFor(() => expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
    for (const box of [...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].slice(0, 2)) await act(async () => box.click());
    expect(sends).toEqual([]);
    await press("Invite @maya and @tom", 2);
    await vi.waitFor(() => expect(container.querySelector("dialog [role=alert]")).not.toBeNull());
    expect(sends.map((sent) => sent.other)).toEqual(["maya", "tom"]);
    expect(sends[0]!.body).toBe(`One quick pint, Friday 9 January at 7:30pm. Meet at The Crown. Can you make it? https://pubmaxxing.com/invite/${TOKEN}`);
    expect(container.textContent).toContain("Couldn\u2019t invite @tom.");

    failTom = false;
    await press("Invite @tom", 1);
    await vi.waitFor(() => expect(container.textContent).toContain("Invited @tom."));
    expect(sends.map((sent) => sent.other)).toEqual(["maya", "tom", "tom"]);
    expect(sends[2]!.clientMessageId).toBe(sends[1]!.clientMessageId);
  });

  async function inviteTom(messages = 1) {
    await press("Choose friends");
    await vi.waitFor(() => expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
    await act(async () => container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1]!.click());
    await press("Invite @tom", messages);
    await vi.waitFor(() => expect(container.querySelector("dialog button[aria-busy=true]")).toBeNull());
  }

  it("clears a previous selection when the host changes group and sends only to the ticked member", async () => {
    await renderMember();
    await press("Choose friends");
    await press("Pick from a group chat");
    const choose = async (group: string) => {
      const picker = container.querySelector<HTMLSelectElement>("dialog select")!;
      await act(async () => {
        picker.value = group;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(container.querySelectorAll("input:checked")).toHaveLength(0);
    };
    await choose("group-a");
    await act(async () => container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await choose("group-b");
    expect(sends).toEqual([]);
    await act(async () => container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1]!.click());
    await press("Invite @zed", 1);
    expect(sends[0]).toMatchObject({ sourceGroup: "group-b", other: "zed" });
  });

  it("asks a selected friend to vote instead of presenting a proposed time as settled", async () => {
    voting = true;
    failTom = false;
    await renderMember();
    await inviteTom();
    expect(sends[0]!.body).toContain("Vote");
    expect(sends[0]!.body).not.toContain("7:30pm");
    expect(sends[0]!.body).toContain(`/invite/${TOKEN}`);
  });

  it("gives the friend a link that opens this invite", async () => {
    failTom = false;
    await renderMember();
    await inviteTom();
    await act(async () => root.render(createElement(MessageBody, { body: sends[0]!.body })));
    const link = container.querySelector("a");
    expect(link?.textContent).toBe("Open invite");
    expect(link?.getAttribute("href")).toBe(`/invite/${TOKEN}`);
    expect(container.textContent).toBe("One quick pint, Friday 9 January at 7:30pm. Meet at The Crown. Can you make it? Open invite");
  });

  it("reuses the key after a lost answer and a reload, and never across accounts or links", async () => {
    answer = () => { throw new TypeError("Failed to fetch"); };
    await renderMember();
    await inviteTom();
    expect(container.textContent).toContain("Couldn\u2019t invite @tom.");
    await renderMember();
    await inviteTom();
    expect(sends[1]!.clientMessageId).toBe(sends[0]!.clientMessageId);
    expect(sends[0]!.clientMessageId).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

    viewer.user = { id: "another-host" };
    await renderMember();
    await inviteTom();
    viewer.user = { id: "host" };
    await renderMember();
    await act(async () => writePlanInviteToken(PLAN, "0".repeat(32)));
    await inviteTom();
    expect(new Set(sends.map((sent) => sent.clientMessageId)).size).toBe(3);
  });

  it("sends a new message when the friend's earlier invite was unsent", async () => {
    answer = () => Response.json({ message: { id: `m${sends.length}`, unsent: sends.length === 1 } }, { status: 201 });
    await renderMember();
    await inviteTom(2);
    expect(sends).toHaveLength(2);
    expect(sends[1]!.clientMessageId).not.toBe(sends[0]!.clientMessageId);
    expect(container.textContent).toContain("Invited @tom.");
  });

  it("offers every friend again once a new link retires the one they hold", async () => {
    failTom = false;
    await renderMember();
    await inviteTom();
    expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(2);
    await act(async () => writePlanInviteToken(PLAN, "0".repeat(32)));
    await vi.waitFor(() => expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
  });

  it("writes the invite from the plan as it stands when the sheet opens", async () => {
    await renderMember();
    const moved = { ...night, plan: { ...night.plan, startTime: "2099-01-09T20:30:00Z" } };
    const before = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).startsWith("/api/plans/") ? Response.json(moved) : before(input, init));
    failTom = false;
    await inviteTom();
    expect(sends[0]!.body).toContain("Friday 9 January at 8:30pm");
  });

  it("keeps the friends door from a host with no account: there it is a sign-in wall in front of the link", async () => {
    viewer.user = null;
    viewer.state = "signed-out";
    await renderMember();
    expect(sharedPayload(container.querySelector<HTMLAnchorElement>("a.planInviteNext__whatsapp")!.href)).toContain(`/invite/${TOKEN}`);
    expect([...container.querySelectorAll("button")].map((button) => button.textContent)).not.toContain("Choose friends");
  });

  it("shows an accessible QR code and copies or shares the invite message with its absolute link", async () => {
    await renderMember();
    await press("Choose friends");
    await vi.waitFor(() => expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
    const linkView = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes("QR code or invite link"));
    await act(async () => linkView!.click());
    expect(container.querySelector('svg[role="img"][aria-label="QR code for your invite link"]')).not.toBeNull();
    const message = `One quick pint, Friday 9 January at 7:30pm. Meet at The Crown. Can you make it? https://pubmaxxing.com/invite/${TOKEN}`;
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    await press("Copy message and link");
    await vi.waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith(message));
    expect(container.textContent).toContain("Invite copied.");

    vi.mocked(openExternalTab).mockReturnValueOnce(true);
    await press("Share on WhatsApp");
    expect(openExternalTab).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(message)}`);
    expect(container.textContent).toContain("Choose who to send it to in WhatsApp.");
    expect(sends).toEqual([]);
  });
});

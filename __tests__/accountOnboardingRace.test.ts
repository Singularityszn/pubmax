// @vitest-environment jsdom
import { act as reactAct, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

const navigationState = vi.hoisted(() => ({ pathname: "/login", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigationState.pathname,
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

const deviceState = vi.hoisted(() => ({
  records: [] as Array<{ userId: string; refreshToken: string; email: string; handle: string | null; lastActiveAt: number }>,
}));

vi.mock("@/components/auth/useDeviceAccounts", () => ({
  useDeviceAccounts: () => deviceState.records,
}));

const requestState = vi.hoisted(() => ({
  calls: [] as string[],
  responses: [] as Array<Response | Error>,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => authState.current,
}));

vi.mock("@/lib/accountBoundFetch", () => ({
  captureAccountAuth: (userId: string | null, session: { access_token?: string } | null) =>
    userId && session?.access_token
      ? { userId, accessToken: session.access_token }
      : null,
  accountBoundFetch: async (
    _auth: unknown,
    input: RequestInfo | URL,
  ) => {
    requestState.calls.push(String(input));
    const response = requestState.responses.shift() ?? Response.json({ complete: true });
    if (response instanceof Error) throw response;
    return response;
  },
}));

import AccountOnboarding from "@/components/identity/AccountOnboarding";
import { readStrictModalFocusTrap } from "@/lib/useFocusTrap";
import { addLinkAwareDestination } from "@/lib/addLink";
import { buildAuthCallbackUrl, defaultEmailAuthNext, HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { markPlanShortlistVoteDoorTaken } from "@/lib/planShortlistVoteReturn";
import * as authedFetch from "@/lib/authedFetch";

let root: Root | null = null;
let container: HTMLDivElement;

async function commit(work: () => void | Promise<void>): Promise<void> {
  if (typeof reactAct === "function") {
    await reactAct(work);
    return;
  }
  work();
  await Promise.resolve();
}

function settleOnboarding(): Promise<void> {
  return commit(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  navigationState.pathname = "/login";
  navigationState.search = "";
  authState.current = {
    user: { id: "user-a" },
    session: { user: { id: "user-a" }, access_token: "token-a" },
    loading: false,
    identityResolved: false,
    signOut: vi.fn(async () => {}),
    switchAccount: vi.fn(async () => ({ status: "unavailable" })),
  };
  deviceState.records = [];
  requestState.calls = [];
  requestState.responses = [];

  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", typeof reactAct === "function");
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await commit(() => root?.unmount());
    root = null;
  }
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("AccountOnboarding cold-open identity race", () => {
  it("claims with the keyboard submit action and returns the search question", async () => {
    vi.useFakeTimers();
    const question = "quiet pub with a fire near soho";
    const door = `/pal/chat?draft=${encodeURIComponent(question)}`;
    const destination = addLinkAwareDestination("signup", door, HANDLE_CLAIM_NEXT);
    const claimUrl = `https://pubmaxxing.com${destination}`;
    const callback = new URL(buildAuthCallbackUrl(claimUrl, defaultEmailAuthNext(claimUrl))!);
    const location = {
      href: `https://pubmaxxing.com${callback.searchParams.get("next")}`,
      assign: vi.fn(),
    };
    vi.stubGlobal("window", new Proxy(window, {
      get: (target, key) => key === "location" ? location : Reflect.get(target, key, target),
    }));
    vi.spyOn(authedFetch, "authedActionFetch").mockResolvedValue(Response.json({ available: true }));
    requestState.responses = [
      Response.json({ complete: false }),
      Response.json({ handle: "night_owl" }),
    ];
    authState.current.identityResolved = true;
    navigationState.pathname = "/u/you";
    await commit(() => root?.render(createElement(AccountOnboarding)));
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    await commit(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "night_owl");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submit = document.querySelector<HTMLButtonElement>('.accountOnboardingPrimary')!;
    await commit(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(submit.disabled).toBe(false);
    const form = document.querySelector<HTMLFormElement>('.accountOnboarding form');
    expect(form).not.toBeNull();
    await commit(() => form!.requestSubmit());

    expect(localStorage.getItem("pubmax_handle")).toBe("night_owl");
    // The new account meets its steps first; each can be skipped.
    expect(location.assign).not.toHaveBeenCalled();
    // The page can open its destination under the steps, and Pal never asks for a handle.
    navigationState.pathname = "/pal/chat";
    await commit(() => root?.render(createElement(AccountOnboarding)));
    for (const step of ["name", "birthday", "done"]) {
      const dialog = document.querySelector(`[data-new-account-step="${step}"]`)!;
      const skip = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Skip")!;
      await commit(() => skip.click());
    }
    expect(location.assign).toHaveBeenCalledWith(door);
    const returned = new URL(location.assign.mock.calls[0]![0], "https://pubmaxxing.com");
    expect(returned.pathname).toBe("/pal/chat");
    expect(returned.searchParams.get("draft")).toBe(question);
  });

  const token = "0123456789abcdef0123456789abcdef";
  it.each([
    ["vote", `/invite/${token}?vote=pub-a`],
    ["pub", "/plan?build=1&add=venue-a&addCity=london"],
    ["Pint Drop", "/map?sel=venue-a&log=1&price=5.20&pintDropReturn=12345678-1234-4000-8000-123456789abc"],
  ] as const)("returns to a pending %s before optional account steps", async (kind, destination) => {
    vi.useFakeTimers();
    const claimUrl = `https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(destination)}`;
    const location = { href: claimUrl, assign: vi.fn() };
    vi.stubGlobal("window", new Proxy(window, {
      get: (target, key) => key === "location" ? location : Reflect.get(target, key, target),
    }));
    if (kind === "vote") markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", null, Date.now());
    vi.spyOn(authedFetch, "authedActionFetch").mockResolvedValue(Response.json({ available: true }));
    requestState.responses = [
      Response.json({ complete: false }),
      Response.json({ handle: "night_owl" }),
    ];
    authState.current.identityResolved = true;
    navigationState.pathname = "/u/you";

    await commit(() => root?.render(createElement(AccountOnboarding)));
    await settleOnboarding();
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    await commit(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "night_owl");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await commit(async () => { await vi.advanceTimersByTimeAsync(300); });
    await commit(() => document.querySelector<HTMLFormElement>('.accountOnboarding form')!.requestSubmit());

    expect(location.assign).toHaveBeenCalledWith(destination);
    expect(document.querySelector('[data-new-account-step]')).toBeNull();
    vi.useRealTimers();
  });

  it("keeps a public crew preview usable until the visitor goes to claim a handle", async () => {
    requestState.responses = [Response.json({ complete: false })];
    authState.current.identityResolved = true;
    const render = () => root?.render(createElement(AccountOnboarding));
    navigationState.pathname = "/social/crews/50000000-0000-4000-8000-000000000001";
    await commit(render);
    await settleOnboarding();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(readStrictModalFocusTrap()).toBe(false);

    navigationState.pathname = "/u/you";
    await commit(render);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(readStrictModalFocusTrap()).toBe(true);
  });

  it("lets an unclaimed account sign out inside the mandatory modal without claiming", async () => {
    requestState.responses = [Response.json({ complete: false })];
    authState.current.identityResolved = true;
    authState.current.user = { id: "user-a", email: "new@example.test" };
    const signOut = vi.fn(async () => {
      authState.current = { ...authState.current, user: null, session: null };
      root?.render(createElement(AccountOnboarding));
    });
    authState.current.signOut = signOut;
    await commit(() => root?.render(createElement(AccountOnboarding)));
    await settleOnboarding();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("new@example.test");
    expect([...dialog.querySelectorAll("button")].find((button) => button.textContent === "Claim handle")?.disabled).toBe(true);
    const exit = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Sign out");
    expect(exit).toBeDefined();
    await commit(() => exit?.click());
    await settleOnboarding();
    expect(signOut).toHaveBeenCalledWith("account");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(requestState.calls).toEqual(["/api/identity/onboarding"]);
    expect(localStorage.getItem("pubmax_handle")).toBeNull();

    requestState.responses = [Response.json({ complete: false, handle: "original" })];
    authState.current = { ...authState.current, user: { id: "user-b" }, session: { user: { id: "user-b" }, access_token: "token-b" } };
    await commit(() => root?.render(createElement(AccountOnboarding)));
    await settleOnboarding();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem("pubmax_handle")).toBe("original");
  });

  it("waits for identity resolution before reading onboarding status", async () => {
    await commit(() => root?.render(createElement(AccountOnboarding)));
    expect(requestState.calls).toHaveLength(0);

    authState.current.identityResolved = true;
    await commit(() => root?.render(createElement(AccountOnboarding)));

    await vi.waitFor(() => expect(requestState.calls).toHaveLength(1));
    expect(requestState.calls).toEqual(["/api/identity/onboarding"]);
  });

  it("reloads an unavailable status after connectivity returns without caching identity", async () => {
    vi.useFakeTimers();
    window.setTimeout = setTimeout;
    window.clearTimeout = clearTimeout;
    requestState.responses = [
      new TypeError("Failed to fetch"),
      new TypeError("Failed to fetch"),
      new TypeError("Failed to fetch"),
      Response.json({ complete: true, handle: "night_owl" }),
    ];
    authState.current.identityResolved = true;

    await commit(() => root?.render(createElement(AccountOnboarding)));
    await settleOnboarding();
    await commit(() => {
      vi.advanceTimersByTime(250);
    });
    await settleOnboarding();
    await commit(() => {
      vi.advanceTimersByTime(1_500);
    });
    await settleOnboarding();
    expect(requestState.calls).toHaveLength(3);
    expect(document.body.childNodes[0]?.nodeName).toBe("SECTION");
    expect(container.childNodes).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);

    await commit(() => {
      window.dispatchEvent(new Event("online"));
    });
    await commit(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await settleOnboarding();

    expect(requestState.calls).toHaveLength(4);
    expect(container.childNodes).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);
    vi.useRealTimers();
  });
});

// @vitest-environment jsdom
// An account sign-out on a device that holds a second account, driven through
// the real AuthProvider, the real switch and the real resume-cookie client. Only
// the Supabase client and the network are fakes.
//
// THE ORDER UNDER TEST: the durable resume cookie's DELETE finishes before the
// next account is installed. The next account's SIGNED_IN persists a new cookie;
// a DELETE still in flight would land after that persist and leave the device
// with no durable session at all.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextValue } from "@/components/auth/authContext";
import { defined } from "./helpers/defined";

const h = vi.hoisted(() => ({
  session: null as Session | null,
  subscriber: null as null | ((event: string, session: Session | null) => void),
  log: [] as string[],
  setSession: vi.fn<(tokens: { refresh_token: string }) => Promise<unknown>>(),
  signOut: vi.fn<() => Promise<void>>(),
  refreshSession: vi.fn(),
  refusal: null as "user_banned" | "invalid_grant" | null,
  onboardingComplete: true,
  releasePlanPush: null as null | (() => Promise<void>),
  readIdentity: vi.fn(async () => ({ ok: true, identity: null })),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/auth/ArrivalWelcome", () => ({ default: () => null }));
vi.mock("@/components/identity/IdentityNudge", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/nativePlatform", () => ({ nativePlatform: () => null, isNativeApp: () => false }));
vi.mock("@/lib/authClient", async (original) => ({
  ...await original<typeof import("@/lib/authClient")>(),
  isAuthConfigured: () => true,
  // A signed-in browser stores its session, so the client loads at once.
  hasStoredBrowserSession: () => h.session !== null,
  ensureSupabaseBrowser: async () => ({ auth: {
    setSession: h.setSession,
    signOut: h.signOut,
    refreshSession: h.refreshSession,
    getSession: async () => ({ data: { session: h.session }, error: null }),
    onAuthStateChange: (callback: typeof h.subscriber) => {
      h.subscriber = callback;
      queueMicrotask(() => callback?.("INITIAL_SESSION", h.session));
      return { data: { subscription: { unsubscribe: () => { h.subscriber = null; } } } };
    },
  } }),
}));
vi.mock("@/lib/planPushRegistration", async (original) => {
  const real = await original<typeof import("@/lib/planPushRegistration")>();
  return { ...real, releasePlanPush: () => h.releasePlanPush?.() ?? real.releasePlanPush() };
});
vi.mock("@/lib/authSessionBootstrap", () => ({
  AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS: 20_000,
  bootstrapAuthSession: async () => h.session ? ({ status: "local", session: h.session }) : ({ status: "none" }),
}));
vi.mock("@/lib/authProviderAvailability", () => ({
  loadSocialAuthProviders: async () => ({ google: true, apple: true, microsoft: true }),
  NO_SOCIAL_AUTH_PROVIDERS: { google: false, apple: false, microsoft: false },
  guardSocialAuthProvider: async (_provider: string, start: () => Promise<unknown>) => ({ result: await start() }),
}));
vi.mock("@/lib/identityClient", async (original) => ({
  ...await original<typeof import("@/lib/identityClient")>(),
  handleClaimRouteAfterSignIn: async () => null,
  resolveCanonicalIdentity: h.readIdentity,
}));

import { PINT_DROP_SIGN_IN_HANDOFF_KEY } from "@/lib/pintDropDraft";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { trackEvent } from "@/lib/analytics";
import { noteTabSignIn } from "@/lib/guestPlanProof";
import { readDeviceAccounts, rememberDeviceAccount } from "@/lib/deviceAccountSessions";
import { setSessionStorageSlot } from "@/lib/browserSessionStore";
import { SIGN_OUT_MARK_CLEAR, signOutUnconfirmed } from "@/lib/signOutMark";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";
import { AuthProvider, useAuth } from "@/components/auth/AuthProvider";

const SUPABASE_URL = "https://handoff.supabase.co";
const token = ["e30", Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"), "unsigned"].join(".");
const leaving = { user: { id: "leaving" }, access_token: token, refresh_token: "leaving-refresh" } as Session;
const NEXT_STORED = "next-stored-refresh";
const NEXT_ROTATED = "next-rotated-refresh";

let actions: AuthContextValue;
function Probe() {
  const auth = useAuth();
  useEffect(() => { actions = auth; }, [auth]);
  return createElement("output", null, auth.user?.id ?? "signed-out");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

let finishDelete: () => void;
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear(); sessionStorage.clear(); document.cookie = SIGN_OUT_MARK_CLEAR;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)() } });
  window.history.replaceState(null, "", "/map");
  h.session = leaving; h.log = [];
  h.refusal = null;
  h.onboardingComplete = true;
  h.releasePlanPush = null;
  vi.clearAllMocks();
  h.signOut.mockImplementation(async () => {
    h.log.push("provider sign-out");
    h.session = null;
    h.subscriber?.("SIGNED_OUT", null);
  });
  h.setSession.mockImplementation(async ({ refresh_token }) => {
    h.log.push(`setSession ${refresh_token}`);
    h.session = { user: { id: "next" }, access_token: token, refresh_token } as Session;
    h.subscriber?.("SIGNED_IN", h.session);
    return { data: { session: h.session, user: h.session.user }, error: null };
  });
  const deleted = new Promise<void>((resolve) => { finishDelete = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/auth/session" && method === "DELETE") {
      h.log.push("cookie DELETE sent");
      await deleted;
      h.log.push("cookie DELETE done");
      return json({ ok: true });
    }
    if (url.startsWith(`${SUPABASE_URL}/auth/v1/token`)) {
      h.log.push("token exchange");
      if (h.refusal) return json({ error_code: h.refusal }, h.refusal === "user_banned" ? 403 : 400);
      return json({ access_token: token, refresh_token: NEXT_ROTATED, expires_in: 3600, token_type: "bearer" });
    }
    if (url === "/api/auth/session") return json({ status: "stored" });
    if (url === "/api/identity/onboarding") return json({ complete: h.onboardingComplete });
    return json({});
  }));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  rememberDeviceAccount(localStorage, { userId: "next", refreshToken: NEXT_STORED }, Date.now());
});

async function mountProvider(): Promise<void> {
  await act(async () => {
    await import("@/components/identity/AccountOnboarding");
    root.render(createElement(AuthProvider, null, createElement(Probe)));
  });
  await vi.waitFor(() => expect(container.textContent).toBe("leaving"));
}

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("an account sign-out that hands the device to the next account", () => {
  it("clears deleted-account artifacts without an authenticated Plan detach", async () => {
    await mountProvider();
    localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "deleted-device", platform: "ios", userId: "leaving", sessionId: "deleted-session", enabled: true, sequence: 1 }));
    rememberDeviceAccount(localStorage, { userId: "leaving", refreshToken: "leaving-refresh" }, Date.now());
    const network = vi.mocked(fetch);
    network.mockClear();
    await act(async () => {
      const pending = actions.signOut("deleted-account");
      finishDelete();
      await pending;
    });
    expect(localStorage.getItem("pubmax:plan-push-binding")).toBeNull();
    expect(readDeviceAccounts(localStorage).some(row => row.userId === "leaving")).toBe(false);
    expect(network.mock.calls.some(([url]) => String(url) === "/api/push-tokens")).toBe(false);
    expect(h.log).toContain("cookie DELETE done");
    expect(container.textContent).toBe("next");
  });
  it("keeps what the other tabs share until the sign-out can no longer be refused", async () => {
    await mountProvider();
    const slot = "sb-handoff-auth-token";
    setSessionStorageSlot({ storage: localStorage, key: slot });
    localStorage.setItem(slot, JSON.stringify(leaving));
    localStorage.setItem("pubmaxx:plan-route-draft:v1", "an unfinished Plan");
    const shared = () => [slot, "pubmaxx:plan-route-draft:v1", "pubmax_account_owner"].map((key) => localStorage.getItem(key));
    const before = shared();
    const seen: unknown[] = [];
    h.releasePlanPush = async () => {
      // A tab comes to the front. This resolves after the page's own answer to the same event.
      await new Promise<void>((resolve) => {
        subscribeToReconnectRecovery(resolve, { events: ["focus"] });
        window.dispatchEvent(new Event("focus"));
      });
      seen.push(signOutUnconfirmed(), shared());
      throw new Error("Couldn't turn off plan alerts. Try again.");
    };
    await act(async () => { await expect(actions.signOut("account")).rejects.toThrow(); });
    expect(seen).toEqual([true, before]);
    expect(shared()).toEqual(before);
    expect(signOutUnconfirmed()).toBe(false);
    expect(h.log).toEqual([]);
    expect(container.textContent).toBe("leaving");
    setSessionStorageSlot(null);
  });

  it("finishes the cookie DELETE before it installs the next account", async () => {
    await mountProvider();
    let pending!: Promise<void>;
    await act(async () => { pending = actions.signOut("account"); });
    await vi.waitFor(() => expect(h.log).toContain("cookie DELETE sent"));
    expect(h.setSession).not.toHaveBeenCalled();

    await act(async () => { finishDelete(); await pending; });

    expect(h.log).toEqual([
      "provider sign-out",
      "cookie DELETE sent",
      "cookie DELETE done",
      "token exchange",
      `setSession ${NEXT_ROTATED}`,
    ]);
    expect(container.textContent).toBe("next");
  });

  it("binds the next account through the auth event and never refreshes the live client", async () => {
    await mountProvider();
    await act(async () => {
      const pending = actions.signOut("account");
      finishDelete();
      await pending;
    });

    expect(deviceAccountOwner(localStorage)).toBe("next");
    expect(readDeviceAccounts(localStorage).map((row) => [row.userId, row.refreshToken]))
      .toEqual([["next", NEXT_ROTATED]]);
    expect(h.refreshSession).not.toHaveBeenCalled();
  });

  it("leaves a refused session signed out, so that account can sign in again", async () => {
    await mountProvider();
    await act(async () => {
      const pending = actions.signOut("refused-session");
      finishDelete();
      await pending;
    });

    expect(h.setSession).not.toHaveBeenCalled();
    expect(h.log).not.toContain("token exchange");
    expect(container.textContent).toBe("signed-out");
    expect(readDeviceAccounts(localStorage).map((row) => row.userId)).toEqual(["next"]);
  });
});

describe("remembered-account refusal feedback", () => {
  it.each([true, false])("shows ban feedback on the guidelines page with onboarding complete: %s", async (complete) => {
    // G14 requires refused switches to show feedback while the rules stay readable.
    window.history.replaceState(null, "", "/terms");
    h.onboardingComplete = complete;
    h.refusal = "user_banned";
    await mountProvider();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => { await actions.switchAccount("next"); });

    const alerts = document.querySelectorAll<HTMLElement>('[role="alert"]');
    expect(alerts).toHaveLength(1);
    const alert = defined(alerts[0], "ban alert");
    expect(alert.textContent).toContain("This account is banned");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const dismiss = alert.querySelector<HTMLButtonElement>("button")!;
    dismiss.focus();
    expect(document.activeElement).toBe(dismiss);
    expect(h.session?.user.id).toBe("leaving");
    expect(readDeviceAccounts(localStorage).find((account) => account.userId === "next")?.refreshToken).toBeNull();
    await act(async () => dismiss.click());
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(["switch", "handoff"] as const)("shows a dismissible ban notice after a refused %s", async (path) => {
    h.refusal = "user_banned";
    await mountProvider();

    await act(async () => {
      if (path === "switch") await actions.switchAccount("next");
      else {
        const pending = actions.signOut("account");
        finishDelete();
        await pending;
      }
    });

    await vi.waitFor(() => expect(document.querySelector('[role="alert"] a[href="/terms"]')).not.toBeNull());
    expect(h.setSession).not.toHaveBeenCalled();
    expect(h.session?.user.id ?? null).toBe(path === "switch" ? "leaving" : null);
    expect(readDeviceAccounts(localStorage).find((account) => account.userId === "next")?.refreshToken).toBeNull();
    const dismiss = document.querySelector<HTMLButtonElement>('[role="alert"] button');
    expect(dismiss).not.toBeNull();
    await act(async () => dismiss?.click());
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps ban feedback and its controls inside the active onboarding modal", async () => {
    window.history.replaceState(null, "", "/social");
    h.refusal = "user_banned";
    h.onboardingComplete = false;
    await mountProvider();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const toggle = dialog.querySelector<HTMLButtonElement>(".authSwitcherToggle")!;
    await act(async () => toggle.click());
    const target = dialog.querySelector<HTMLButtonElement>("button.authSwitcherRow")!;
    await act(async () => target.click());

    const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    const terms = alert!.querySelector<HTMLAnchorElement>('a[href="/terms"]')!;
    expect(terms).not.toBeNull();
    expect(terms.closest("[inert]")).toBeNull();
    terms.focus();
    expect(document.activeElement).toBe(terms);
    const dismiss = alert!.querySelector<HTMLButtonElement>("button")!;
    dismiss.focus();
    expect(document.activeElement).toBe(dismiss);
    await act(async () => dismiss.click());
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(h.session?.user.id).toBe("leaving");
    expect(h.setSession).not.toHaveBeenCalled();
  });

  it("keeps an ordinary successful manual switch working", async () => {
    await mountProvider();
    await act(async () => { await actions.switchAccount("next"); });
    expect(h.session?.user.id).toBe("next");
    expect(deviceAccountOwner(localStorage)).toBe("next");
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(["switch", "handoff"] as const)("does not label an expired credential as a ban after a %s", async (path) => {
    h.refusal = "invalid_grant";
    await mountProvider();
    await act(async () => {
      if (path === "switch") await actions.switchAccount("next");
      else {
        const pending = actions.signOut("account");
        finishDelete();
        await pending;
      }
    });
    expect(h.setSession).not.toHaveBeenCalled();
    expect(readDeviceAccounts(localStorage).find((account) => account.userId === "next")?.refreshToken).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});


it.each(["sign-out", "switch"] as const)("clears an abandoned draft on a provider %s event", async (transition) => {
  await mountProvider();
  localStorage.setItem(PINT_DROP_SIGN_IN_HANDOFF_KEY, JSON.stringify({ venueId: "venue-1", token: "old-return", draft: { form: { note: "Private note" } } }));
  await act(async () => {
    h.session = transition === "switch" ? { ...leaving, user: { ...leaving.user, id: "next" } } : null;
    h.subscriber!(transition === "switch" ? "SIGNED_IN" : "SIGNED_OUT", h.session);
  });
  expect(localStorage.getItem(PINT_DROP_SIGN_IN_HANDOFF_KEY)).toBeNull();
});

describe("a SIGNED_IN that supabase-js sends again when a tab loads or comes to the front", () => {
  const renewed = Object.assign(structuredClone(leaving), { user: { id: "leaving", user_metadata: { name: "Before" } } }) as Session;
  let saves: string[];

  async function announce(next: Session, visibility: "hidden" | "visible"): Promise<{ reads: number; saves: string[]; sameSession: boolean }> {
    const before = actions.session;
    h.readIdentity.mockClear(); saves.length = 0;
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
    await act(async () => { h.subscriber!("SIGNED_IN", structuredClone(next)); });
    return { reads: h.readIdentity.mock.calls.length, saves: [...saves], sameSession: actions.session === before };
  }

  beforeEach(async () => {
    saves = [];
    const network = vi.mocked(fetch);
    const respond = network.getMockImplementation()!;
    network.mockImplementation(async (input, init) => {
      if (String(input) === "/api/auth/session" && init?.method === "POST") saves.push(JSON.parse(String(init.body)).refreshToken);
      return respond(input, init);
    });
    h.session = renewed;
    await mountProvider();
    await vi.waitFor(() => expect(saves).toEqual([renewed.refresh_token]));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("saves no cookie again, and asks who this is only in the tab in front", async () => {
    expect(await announce(renewed, "hidden")).toEqual({ reads: 0, saves: [], sameSession: true });
    expect(await announce(renewed, "visible")).toEqual({ reads: 1, saves: [], sameSession: false });
  });

  it.each<[string, Session, string]>([
    ["access token", { ...renewed, access_token: `${token}-next` }, renewed.refresh_token],
    ["refresh token", { ...renewed, refresh_token: "rotated-refresh" }, "rotated-refresh"],
    ["account", { ...renewed, user: { ...renewed.user, id: "next" } }, renewed.refresh_token],
    ["user record", { ...renewed, user: { ...renewed.user, user_metadata: { name: "After" } } }, renewed.refresh_token],
  ])("asks and saves in a hidden tab for a different %s", async (_change, next, saved) => {
    expect(await announce(next, "hidden")).toEqual({ reads: 1, saves: [saved], sameSession: false });
  });
});

it.each(["hidden", "visible"] as const)("counts a sign-in only in the tab that made it, when that tab is %s", async (visibility) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
  const counted = async (madeHere: boolean) => {
    vi.mocked(trackEvent).mockClear();
    h.session = null;
    window.history.replaceState(null, "", "/login");
    await act(async () => { root.render(createElement(AuthProvider, { key: String(madeHere) }, createElement(Probe))); });
    await vi.waitFor(() => expect(h.subscriber).not.toBeNull());
    if (madeHere) noteTabSignIn(sessionStorage, `e30.${btoa(JSON.stringify({ sub: "leaving" }))}.unsigned`);
    await act(async () => { h.subscriber!("SIGNED_IN", leaving); });
    expect(container.textContent).toBe("leaving");
    return vi.mocked(trackEvent).mock.calls.filter(([name]) => name === "user_signed_in").length;
  };
  expect(await counted(false)).toBe(0);
  expect(await counted(true)).toBe(1);
  vi.restoreAllMocks();
});

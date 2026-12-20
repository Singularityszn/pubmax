// @vitest-environment jsdom
import { act, createElement, Suspense, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextValue } from "@/components/auth/authContext";

const h = vi.hoisted(() => ({
  navigate: vi.fn(), getSession: vi.fn(),
  session: null as Session | null,
  subscriber: null as null | ((event: string, session: Session | null) => void),
}));
const router = vi.hoisted(() => ({ push: h.navigate, replace: h.navigate, prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/u/you", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/auth/ArrivalWelcome", () => ({ default: () => null }));
vi.mock("@/components/identity/AccountOnboarding", () => ({ default: () => null }));
vi.mock("@/components/identity/IdentityNudge", () => ({ default: () => null }));
vi.mock("@/lib/analytics", async (original) => ({
  ...await original<typeof import("@/lib/analytics")>(),
  trackEvent: vi.fn(), analyticsCollectionAllowed: () => false,
}));
vi.mock("@/lib/nativePlatform", () => ({ nativePlatform: () => null, isNativeApp: () => false }));
vi.mock("@/lib/authClient", async (original) => ({
  ...await original<typeof import("@/lib/authClient")>(),
  isAuthConfigured: () => true,
  // A signed-in browser stores its session, so the client loads at once.
  hasStoredBrowserSession: () => h.session !== null,
  ensureSupabaseBrowserForSession: () => new Promise(() => {}),
  getAccessToken: async () => h.session?.access_token ?? null,
  ensureSupabaseBrowser: async () => ({ auth: {
    getSession: h.getSession,
    onAuthStateChange: (callback: typeof h.subscriber) => {
      h.subscriber = callback;
      queueMicrotask(() => callback?.("INITIAL_SESSION", h.session));
      return { data: { subscription: { unsubscribe: () => { h.subscriber = null; } } } };
    },
  } }),
}));
vi.mock("@/lib/authProviderAvailability", () => ({
  loadSocialAuthProviders: async () => ({ google: true, apple: true, microsoft: true }),
  NO_SOCIAL_AUTH_PROVIDERS: { google: false, apple: false, microsoft: false },
  guardSocialAuthProvider: async (_provider: string, start: () => Promise<unknown>) => ({ result: await start() }),
}));
vi.mock("@/lib/authSessionResumeClient", async (original) => ({
  ...await original<typeof import("@/lib/authSessionResumeClient")>(),
  clearPersistedSession: async () => {}, persistSessionForResume: async () => "stored", markResumePersisted: () => {},
  resumeAlreadyPersisted: () => true, requestResumeLink: vi.fn(),
}));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/SiteNavMore", () => ({ default: () => null }));
vi.mock("@/components/social/CrewsPanel", () => ({ default: () => null }));
vi.mock("@/components/social/StarterPacks", () => ({ default: () => null }));
vi.mock("@/components/social/FindYourLot", () => ({ default: () => null }));
vi.mock("@/components/social/PeopleDirectory", () => ({ default: () => null }));
vi.mock("@/components/social/PubRankingPanel", () => ({ default: () => null }));
vi.mock("@/components/social/CreatorListsLane", () => ({ default: () => null }));
vi.mock("@/components/founding/FoundersWallLink", () => ({ default: () => null }));
vi.mock("@/app/social/SocialComposer", () => ({
  default: () => createElement("button", { type: "button" }, "Post"),
}));
vi.mock("@/app/social/SocialTagInbox", () => ({ default: () => null }));
vi.mock("@/app/social/SocialOutbox", () => ({ default: () => null }));
vi.mock("@/components/profile/PubmaxxAccountHub", () => ({ default: () => null }));
vi.mock("@/components/profile/ProfileTimeline", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedList", () => ({ default: () => null }));

import { AuthProvider, useAuth } from "@/components/auth/AuthProvider";
import SocialPageClient from "@/app/social/SocialPageClient";
import type { PublicFeed } from "@/app/social/SocialPublicPanels";
import SocialAccountGate from "@/components/social/SocialAccountGate";
import ProfilePageClient from "@/app/u/[handle]/ProfilePageClient";
import { forgetCurrentIdentityRead, readCurrentIdentity } from "@/lib/currentIdentityRead";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";

const account = (id: string) => ({ user: { id }, access_token: `token-${id}`, refresh_token: `refresh-${id}` }) as Session;
let actions: AuthContextValue;
function Probe() {
  const auth = useAuth();
  useEffect(() => { actions = auth; }, [auth]);
  return null;
}
let root: Root;
let host: HTMLDivElement;
let identityResponse: () => Promise<Response>;
let sessionStatus: number;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  localStorage.clear(); sessionStorage.clear(); forgetCurrentIdentityRead();
  setProviderIdentity("supabase", null); setProviderAuthState("supabase", "unresolved");
  h.session = account("alice");
  h.getSession.mockImplementation(async () => ({ data: { session: h.session }, error: null }));
  window.history.replaceState(null, "", "/map");
  identityResponse = async () => json({ error: "unavailable" }, 503);
  sessionStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/auth/session")) return json({ hint: null }, sessionStatus);
    if (url.includes("/api/profiles/you")) return json({}, sessionStatus);
    if (url.includes("/api/identity/handle/current")) return identityResponse();
    if (url.includes("/api/social/access")) return json({ state: "verified", draftScope: "a".repeat(43), viewerHandle: h.session?.user.id });
    return json({ posts: [], items: [], drops: [], nextCursor: null });
  }));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); forgetCurrentIdentityRead(); vi.unstubAllGlobals(); vi.useRealTimers();
});
async function mount(surface: "social" | "discover" | "you") {
  const content = surface === "you"
    ? createElement(ProfilePageClient, { handle: "you" })
    : createElement(SocialAccountGate, { returnTo: "/social", server: "ready" }, createElement(SocialPageClient, {
        initialState: surface === "discover"
          ? { valid: true, tab: "discover", feed: null, area: null }
          : { valid: true, tab: "posts", feed: "following", area: null },
        rivalry: [], heritageCrawls: [],
        publicFeed: Promise.resolve<PublicFeed>({
          publicCrawls: [],
          publicPints: [],
          publicAlternatives: {
            crawls: [],
            prices: [{
              venueId: "test-pub",
              name: "The Test Arms",
              href: "/map?venue=test-pub",
              drink: "Best Bitter",
              serving: "pint",
              priceGbp: 5.2,
              publisher: { label: "The Test Arms menu", url: "https://example.com/menu" },
              observedOn: "2026-10-01",
            }],
            priceRead: "ready",
          },
        }),
      }));
  await act(async () => root.render(createElement(AuthProvider, { clerkIntegrationConfigured: false },
    createElement(Probe), createElement(Suspense, { fallback: "Loading" }, content))));
}
function retry() {
  const button = [...host.querySelectorAll("button")].find((item) => /retry/i.test(item.textContent ?? ""));
  expect(button, host.textContent ?? "").toBeDefined();
  button!.click();
}
function expectVerifiedSocialControls() {
  expect(host.querySelector(".sampleSkeleton.socialFeed")).toBeNull();
  const controls = host.querySelector('nav[aria-label="Post lanes"]');
  expect(controls).not.toBeNull();
  expect(controls?.closest("[data-sample-skeleton]")).toBeNull();
}

describe("account identity recovery", () => {
  it.each(["you", "social", "discover"] as const)("recovers %s after the session read returns 429", async (surface) => {
    h.session = null;
    sessionStatus = 429;
    await mount(surface);

    expect(actions.providerAuthState).toBe("unavailable");
    expect(actions.identityResolved).toBe(false);
    expect(actions.handle).toBeNull();
    expect(host.querySelector(surface === "you" ? 'main a[href="/pal"]' : 'main a[href="/map"]')).not.toBeNull();
    expect(host.querySelector('main a[href^="/login"]')).toBeNull();
    expect(host.querySelector('[aria-label="Loading your profile"]')).toBeNull();
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Post")).toBe(false);
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
      String(url).startsWith("/api/social/access") ||
      (String(url).startsWith("/api/profiles/") && new Headers(init?.headers).has("authorization")),
    )).toBe(false);
    expect(h.navigate).not.toHaveBeenCalled();

    await act(async () => retry());
    expect(actions.providerAuthState).toBe("unavailable");

    sessionStatus = 200;
    await act(async () => retry());
    expect(actions.providerAuthState).toBe("signed-out");
    expect(host.querySelector('main a[href^="/login"]')).not.toBeNull();
  });

  it.each(["online", "Retry", "focus"] as const)("handles %s during a failed Social resume check", async (trigger) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.session = null;
    window.history.replaceState(null, "", "/social");
    sessionStatus = 503;
    await mount("social");
    // The public panels are a lazy chunk. Wait for it, not for earlier tests to have loaded it.
    await act(async () => { await vi.dynamicImportSettled(); });

    const accountAlert = () => host.querySelector('main [role="alert"]');
    const publicPrice = () => host.querySelector('main a[href="/map?venue=test-pub"]')?.closest("li");
    const signIn = () => host.querySelector('main a[href^="/login"]');
    expect(accountAlert()?.querySelector("button")?.textContent).toBe("Retry");
    expect(publicPrice()?.textContent).toContain("£5.20");
    expect(signIn()).toBeNull();

    let failResumeCheck!: (response: Response) => void;
    const pendingResumeCheck = new Promise<Response>((resolve) => { failResumeCheck = resolve; });
    const network = vi.mocked(fetch);
    const respond = network.getMockImplementation()!;
    network.mockImplementation((input, init) => String(input) === "/api/auth/session"
      ? pendingResumeCheck
      : respond(input, init));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(network.mock.calls.filter(([input]) => String(input) === "/api/auth/session")).toHaveLength(2);

    sessionStatus = 200;
    network.mockImplementation(respond);
    await act(async () => {
      if (trigger === "Retry") retry();
      else window.dispatchEvent(new Event(trigger));
      if (trigger === "online") await vi.runOnlyPendingTimersAsync();
    });
    expect(accountAlert()).not.toBeNull();
    expect(publicPrice()?.textContent).toContain("£5.20");
    expect(network.mock.calls.filter(([input]) => String(input) === "/api/auth/session")).toHaveLength(2);

    await act(async () => { failResumeCheck(json({}, 503)); });

    if (trigger === "online") {
      expect(accountAlert()).toBeNull();
      expect(signIn()).not.toBeNull();
      expect(publicPrice()).toBeUndefined();
    } else {
      expect(accountAlert()).not.toBeNull();
      expect(signIn()).toBeNull();
      expect(publicPrice()?.textContent).toContain("£5.20");
    }
    expect(network.mock.calls.filter(([input]) => String(input) === "/api/auth/session"))
      .toHaveLength(trigger === "online" ? 3 : 2);
  });

  it("lets a signed-in Social viewer retry a failed identity read without a reload", async () => {
    identityResponse = async () => json({}, 429);
    await mount("social");
    expect(host.querySelector(".sampleSkeleton.socialFeed")).toBeNull();
    expect(host.querySelector('section[aria-label="Social posts"]')).toBeNull();
    expect(host.querySelector('main a[href^="/login"]')).toBeNull();
    expect(actions.identityResolved).toBe(false);
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Post")).toBe(false);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/social/access"))).toBe(false);
    identityResponse = async () => json({ handle: "alice" });
    await act(async () => retry());
    expect(actions.identityResolved).toBe(true);
    expect(actions.handle).toBe("alice");
    expect(host.querySelector('main a[href^="/login"]')).toBeNull();
    expectVerifiedSocialControls();
  });

  it("lets the You page recover without treating an unavailable account as a missing handle", async () => {
    await mount("you");
    expect(host.textContent).toContain("Your profile could not load");
    expect(host.textContent).not.toContain("Claim");
    identityResponse = async () => json({ handle: "alice" });
    await act(async () => retry());
    expect(actions.identityResolved).toBe(true);
    expect(h.navigate).toHaveBeenCalledWith("/u/alice");
  });

  it.each(["original", "retry"] as const)("recovers a stalled Social identity read from the %s request", async (winner) => {
    vi.useFakeTimers();
    let release!: (response: Response) => void;
    identityResponse = () => new Promise((resolve) => { release = resolve; });
    await mount("social");
    expect(host.querySelector(".sampleSkeleton.socialFeed")).not.toBeNull();
    expect(host.querySelector('section[aria-label="Social posts"]')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(host.querySelector(".sampleSkeleton.socialFeed")).toBeNull();
    expect(host.querySelector('section[aria-label="Social posts"]')).toBeNull();
    expect(actions.identityResolved).toBe(false);
    expect(host.textContent).toContain("Retry");
    if (winner === "original") {
      const freshRead = vi.fn(async () => json({ handle: "alice" }));
      const next = readCurrentIdentity("alice", freshRead);
      expect(freshRead).toHaveBeenCalledOnce();
      await next;
      await act(async () => release(json({ handle: "alice" })));
    } else {
      identityResponse = async () => json({ handle: "alice" });
      await act(async () => retry());
      expect(actions.handle).toBe("alice");
      expectVerifiedSocialControls();
      await act(async () => release(json({ handle: "obsolete" })));
    }
    expect(actions.handle).toBe("alice");
    expect(localStorage.getItem("pubmax_handle")).toBe("alice");
    expectVerifiedSocialControls();
  });

  it("does not publish another account's late identity after an account switch", async () => {
    let release!: (response: Response) => void;
    identityResponse = () => new Promise((resolve) => { release = resolve; });
    await mount("social");
    expect(host.querySelector(".sampleSkeleton.socialFeed")).not.toBeNull();
    expect(host.querySelector('section[aria-label="Social posts"]')).toBeNull();
    identityResponse = async () => json({ handle: "bob" });
    await act(async () => {
      h.session = account("bob");
      h.subscriber?.("SIGNED_IN", h.session);
    });
    expect(actions.handle).toBe("bob");
    expectVerifiedSocialControls();
    await act(async () => release(json({ handle: "alice" })));
    expect(actions.user?.id).toBe("bob");
    expect(actions.handle).toBe("bob");
    expect(localStorage.getItem("pubmax_handle")).toBe("bob");
    expectVerifiedSocialControls();
  });

  it.each(["malformed", "rejected"])("offers recovery for a %s identity response", async (failure) => {
    identityResponse = failure === "malformed"
      ? async () => json({})
      : async () => { throw new TypeError("Network unavailable"); };
    await mount("you");
    expect(actions.identityResolved).toBe(false);
    expect(host.textContent).toContain("Your profile could not load");
    identityResponse = async () => json({ handle: "alice" });
    await act(async () => retry());
    expect(actions.handle).toBe("alice");
  });

  it("keeps a confirmed missing handle distinct from an unavailable identity", async () => {
    identityResponse = async () => json({ handle: null });
    await mount("you");
    expect(actions.identityResolved).toBe(true);
    expect(actions.handle).toBeNull();
    expect(host.textContent).not.toContain("Your profile could not load");
    expect(host.querySelector('[aria-label="Loading your profile"]')).toBeNull();
  });
});

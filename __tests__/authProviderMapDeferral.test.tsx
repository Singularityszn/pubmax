// @vitest-environment jsdom
// A signed-out reader opening the map, driven through the real AuthProvider.
// Only the Supabase client and the network are fakes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  loads: 0,
  hint: null as unknown,
  built: Promise.resolve() as Promise<unknown>,
  announceClient: () => {},
  sessionRead: Promise.resolve({ data: { session: null }, error: null }),
  initialEvent: null as null | ((event: string, session: null) => void),
  emitInitial: true,
  storedSession: false,
  signInWithOtp: vi.fn(async () => ({ error: null })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => window.location.pathname }));
vi.mock("@/components/auth/ArrivalWelcome", () => ({ default: () => null }));
vi.mock("@/components/identity/AccountOnboarding", () => ({ default: () => null }));
vi.mock("@/components/identity/IdentityNudge", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/nativePlatform", () => ({ isDesktopApp: () => false, nativePlatform: () => null, isNativeApp: () => false }));
vi.mock("@/lib/authClient", async (original) => {
  const browser = async () => {
    h.loads += 1;
    h.announceClient();
    return { auth: {
      getSession: () => h.sessionRead,
      signInWithOtp: h.signInWithOtp,
      onAuthStateChange: (callback: (event: string, session: null) => void) => {
        h.initialEvent = callback;
        if (h.emitInitial) queueMicrotask(() => callback("INITIAL_SESSION", null));
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    } };
  };
  return {
    ...await original<typeof import("@/lib/authClient")>(),
    isAuthConfigured: () => true,
    ensureSupabaseBrowser: browser,
    ensureSupabaseBrowserForSession: () => h.built,
    hasStoredBrowserSession: () => h.storedSession,
  };
});
vi.mock("@/lib/authProviderAvailability", () => ({
  loadSocialAuthProviders: async () => ({ google: true, apple: true, microsoft: true }),
  NO_SOCIAL_AUTH_PROVIDERS: { google: false, apple: false, microsoft: false },
  guardSocialAuthProvider: async (_provider: string, start: () => Promise<unknown>) => ({ result: await start() }),
  hasSocialAuthProviders: (providers: Record<string, boolean>) => Object.values(providers).some(Boolean),
}));

import { AuthProvider, useAuth } from "@/components/auth/AuthProvider";
import { PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import { beginAuthAttempt } from "@/lib/authRedirect";
import SignInButton from "@/components/auth/SignInButton";

function Probe() {
  const auth = useAuth();
  return createElement("output", null, `${auth.loading ? "loading" : "settled"}:${auth.supabaseAuthState}`);
}

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear(); sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://deferral.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (_name: string, callback: () => Promise<unknown>) => callback() } });
  window.history.replaceState(null, "", "/map");
  h.loads = 0;
  h.hint = null;
  h.built = new Promise((resolve) => { h.announceClient = () => resolve(null); });
  h.sessionRead = Promise.resolve({ data: { session: null }, error: null });
  h.initialEvent = null;
  h.emitInitial = true;
  h.storedSession = false;
  h.signInWithOtp.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/auth/session") return new Response(JSON.stringify({ hint: h.hint }), { status: 200 });
    return new Response("{}", { status: 200 });
  }));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function mount() {
  await act(async () => { root.render(createElement(AuthProvider, { clerkIntegrationConfigured: false }, createElement(Probe))); });
}

describe("a signed-out reader opening the map", () => {
  it.each(["pointerdown", "keydown"])("prepares a visible email form on %s, but not on automatic focus", async (type) => {
    let finish!: () => void;
    h.sessionRead = new Promise((resolve) => { finish = () => resolve({ data: { session: null }, error: null }); });
    await act(async () => {
      root.render(createElement(AuthProvider, { clerkIntegrationConfigured: false }, createElement(SignInButton)));
    });
    const input = container.querySelector<HTMLInputElement>("input[type=email]")!;
    await act(async () => input.focus());
    expect(h.loads).toBe(0);

    await act(async () => input.dispatchEvent(type === "keydown"
      ? new KeyboardEvent(type, { key: "a", bubbles: true })
      : new Event(type, { bubbles: true })));

    expect(h.loads).toBeGreaterThan(0);
    expect(input.disabled).toBe(false);
    expect(h.signInWithOtp).not.toHaveBeenCalled();
    await act(async () => { finish(); });
  });

  it("is answered signed out before the pins without loading supabase-js", async () => {
    await mount();

    await vi.waitFor(() => expect(container.textContent).toBe("settled:signed-out"));
    expect(h.loads).toBe(0);

    await act(async () => { window.dispatchEvent(new Event(PINS_VISIBLE_EVENT)); });
    expect(h.loads).toBe(0);
    expect(container.textContent).toBe("settled:signed-out");
  });

  it("loads the client at once when the durable resume cookie can restore a session", async () => {
    h.hint = { maskedEmail: "k***@example.test" };
    await mount();

    await vi.waitFor(() => expect(h.loads).toBe(1));
  });

  it.each([429, 503, "timeout"] as const)("reports an unavailable resume probe without fetching the SDK for %s", async (failure) => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input) === "/api/auth/session") {
        if (failure === "timeout") throw new DOMException("Request timed out", "TimeoutError");
        return new Response("{}", { status: failure });
      }
      return new Response("{}", { status: 200 });
    });
    await mount();

    expect(h.loads).toBe(0);
    expect(container.textContent).toBe("settled:unavailable");
    await act(async () => { window.dispatchEvent(new Event(PINS_VISIBLE_EVENT)); });
    expect(h.loads).toBe(0);
    vi.mocked(fetch).mockImplementation(async () => Response.json({ hint: null }));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await vi.waitFor(() => expect(container.textContent).toBe("settled:signed-out"));
    expect(h.loads).toBe(0);
  });

  it.each([
    ["online", false], ["visible", false], ["focus", false],
    ["online", true], ["visible", true], ["focus", true],
  ] as const)("handles %s recovery before pins with a pending sign-in of %s", async (event, pending) => {
    vi.mocked(fetch).mockImplementation(async () => new Response("{}", { status: 503 }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const wake = async () => {
      await act(async () => {
        if (event === "visible") document.dispatchEvent(new Event("visibilitychange"));
        else window.dispatchEvent(new Event(event));
        await vi.runAllTimersAsync();
      });
    };
    try {
      await mount();
      expect(container.textContent).toBe("settled:unavailable");
      expect(h.loads).toBe(0);
      if (pending) {
        expect(beginAuthAttempt(window.location.href, undefined, {
          persistentStorage: localStorage, tabStorage: sessionStorage, cryptoProvider: crypto,
        }).ok).toBe(true);
      }
      await wake();
      if (pending) {
        // A pending sign-in permits recovery to load the SDK before pins.
        expect(h.loads).toBe(1);
        expect(container.textContent).toBe("settled:unavailable");
        vi.mocked(fetch).mockImplementation(async () => Response.json({ hint: null }));
        await wake();
        expect(container.textContent).toBe("settled:signed-out");
      } else {
        expect(h.loads).toBe(0);
        expect(container.textContent).toBe("settled:unavailable");
      }
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(["/login", "/auth/reset-password", "/auth/callback"])("permits client loading after navigating to %s", async (pathname) => {
    vi.mocked(fetch).mockImplementation(async () => new Response("{}", { status: 503 }));
    await mount();
    expect(h.loads).toBe(0);
    expect(container.textContent).toBe("settled:unavailable");

    window.history.pushState(null, "", "/map/manchester");
    await mount();
    expect(h.loads).toBe(0);

    window.history.pushState(null, "", pathname);
    await mount();
    await vi.waitFor(() => expect(container.textContent).toBe("settled:unavailable"));
    expect(h.loads).toBe(1);

    window.history.replaceState(null, "", "/map");
    await mount();
    expect(h.loads).toBe(1);
  });
});

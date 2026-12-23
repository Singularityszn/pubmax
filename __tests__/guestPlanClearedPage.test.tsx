// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: null as Session | null }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/plan", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/auth/ArrivalWelcome", () => ({ default: () => null }));
vi.mock("@/components/identity/AccountOnboarding", () => ({ default: () => null }));
vi.mock("@/components/identity/IdentityNudge", () => ({ default: () => null }));
vi.mock("@/lib/analytics", async (original) => ({ ...await original<typeof import("@/lib/analytics")>(), trackEvent: vi.fn(), analyticsCollectionAllowed: () => false }));
vi.mock("@/lib/authClient", async (original) => ({
  ...await original<typeof import("@/lib/authClient")>(),
  isAuthConfigured: () => true,
  hasStoredBrowserSession: () => h.session !== null,
  getAccessToken: async () => h.session?.access_token ?? null,
  ensureSupabaseBrowser: async () => ({ auth: {
    getSession: async () => ({ data: { session: h.session }, error: null }),
    onAuthStateChange: (callback: (event: string, session: Session | null) => void) => {
      queueMicrotask(() => callback("INITIAL_SESSION", h.session));
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
  } }),
}));

import { AuthProvider } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useTabPlanAccount } from "@/components/plan/useTabPlan";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner, markGuestTab, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { noteTabSignIn } from "@/lib/guestPlanProof";
import { holdGuestPlanForTabSignIn, keepTabPlanForSignIn } from "@/lib/planSignIn";

const account = (id: string) => ({ user: { id }, access_token: `h.${btoa(JSON.stringify({ sub: id }))}.s`, refresh_token: `refresh-${id}` }) as Session;
const otherTab = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
};

/** `/plan` is the first page to load. Returns whether any render had the notice, and whether the page still has it when it settled. */
async function openPlan(): Promise<{ ever: boolean; settled: boolean; signedOut: boolean }> {
  setProviderIdentity("supabase", null);
  setProviderAuthState("supabase", "unresolved");
  const seen: boolean[] = [];
  let signedOut = false;
  function Page() {
    seen.push(useTabPlanAccount().planCleared);
    signedOut = useViewerSession().signedOut;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(AuthProvider, null, createElement(Page))); });
  await act(async () => { await vi.waitFor(() => expect(h.session !== null || signedOut).toBe(true)); });
  const page = { ever: seen.includes(true), settled: seen.at(-1)!, signedOut };
  await act(async () => { root.unmount(); });
  return page;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).includes("/api/auth/session") ? { hint: null } : {}), { status: 200 })));
  localStorage.clear();
  sessionStorage.clear();
  // A guest made a Plan in a tab that is closed now. A signs in from another page here, and never opens /plan.
  markGuestTab(localStorage, sessionStorage, true);
  localStorage.setItem("pubmax:plan-route-draft:v2", "guest route");
  keepTabPlanForSignIn(localStorage, sessionStorage);
  const { access_token } = account("user-a");
  noteTabSignIn(sessionStorage, access_token);
  holdGuestPlanForTabSignIn(localStorage, sessionStorage, access_token);
  bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
  h.session = account("user-a");
});
afterEach(() => { vi.unstubAllGlobals(); });

it("tells the account whose sign-in cleared the plan, once, on a page that loads first", async () => {
  expect(await openPlan()).toMatchObject({ ever: true, settled: true });
  expect((await openPlan()).ever).toBe(false);
});

it.each([
  ["A signs out in another tab", () => { releaseDeviceAccountOwner(localStorage, otherTab()); h.session = null; }],
  ["A's session ends", () => { h.session = null; }],
  ["B signs in from another tab", () => { bindDeviceAccountOwner("user-b", localStorage, otherTab()); h.session = account("user-b"); }],
])("never tells the next person, in any render, when %s while the tab is away, and still tells A later", async (_, happens) => {
  happens();
  const next = await openPlan();
  expect([next.ever, next.signedOut]).toEqual([false, h.session === null]);
  h.session = account("user-a");
  expect((await openPlan()).ever).toBe(true);
});

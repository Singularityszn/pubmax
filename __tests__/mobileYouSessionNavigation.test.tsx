// @vitest-environment jsdom
import { act, createContext, createElement, useContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAuthState } from "@/lib/authProviderRevision";

const auth = vi.hoisted(() => ({
  user: null as null | { id: string },
  handle: null as string | null,
  identityResolved: true,
  providerAuthState: "signed-out" as ProviderAuthState,
}));

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth }));
const router = vi.hoisted(() => ({ prefetch: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tonight",
  useRouter: () => router,
}));
// The href Next is opening, or null. A link reads its own status, as it does
// under the real router.
const hop = vi.hoisted(() => ({ pendingHref: null as string | null }));
const LinkHref = createContext<string | null>(null);
vi.mock("next/link", () => ({
  useLinkStatus: () => {
    const href = useContext(LinkHref);
    return { pending: href !== null && href === hop.pendingHref };
  },
  default: ({ prefetch, onNavigate, ...props }: {
    href: string;
    prefetch?: boolean;
    onNavigate?: (event: { preventDefault: () => void }) => void;
    children?: ReactNode;
  }) => {
    void prefetch;
    return createElement(LinkHref.Provider, { value: props.href }, createElement("a", {
      ...props,
      onClick: (event: { preventDefault: () => void }) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => {} });
      },
    }));
  },
}));

import MobileTabBar from "@/components/nav/MobileTabBar";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { IDLE_TAB_WARM_DELAY_MS } from "@/lib/idleTabWarm";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("pubmax_handle", "karan");
  auth.user = null;
  auth.handle = null;
  auth.identityResolved = true;
  auth.providerAuthState = "signed-out";
  router.push.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
});

async function renderYouDestination(): Promise<string | null | undefined> {
  await act(async () => root.render(createElement(YouAvatarLink)));
  return host.querySelector<HTMLAnchorElement>('a[aria-label="You"]')?.getAttribute("href");
}

describe("You navigation with a cached profile handle", () => {
  it("opens the session-owned You route after sign-out instead of the cached public profile", async () => {
    expect(await renderYouDestination()).toBe("/u/you");
    expect(localStorage.getItem("pubmax_handle")).toBe("karan");
  });

  it("uses the signed-in account's canonical handle instead of the cached handle", async () => {
    auth.user = { id: "second-account" };
    auth.handle = "alice";
    auth.providerAuthState = "authenticated";
    expect(await renderYouDestination()).toBe("/u/alice");

    auth.user = null;
    auth.handle = null;
    auth.providerAuthState = "signed-out";
    expect(await renderYouDestination()).toBe("/u/you");
  });
});

describe("idle tab prefetch", () => {
  it.each([false, true])("warms Social only if the dock takes up space (visible: %s)", async (visible) => {
    vi.useFakeTimers();
    router.prefetch.mockClear();
    const layout = vi.spyOn(Element.prototype, "getClientRects")
      .mockReturnValue({ length: Number(visible) } as DOMRectList);
    try {
      await act(async () => root.render(createElement(MobileTabBar)));
      await act(async () => {
        window.dispatchEvent(new Event("load"));
        await vi.advanceTimersByTimeAsync(IDLE_TAB_WARM_DELAY_MS + 1);
      });
      expect(router.prefetch.mock.calls.some(([href]) => href === "/social")).toBe(visible);
    } finally {
      for (const [, options] of router.prefetch.mock.calls) options?.onInvalidate?.();
      layout.mockRestore();
      vi.useRealTimers();
    }
  });
});

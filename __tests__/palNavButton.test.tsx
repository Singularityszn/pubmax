// @vitest-environment jsdom
import { act, createElement, Fragment, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/tonight" }));
const auth = vi.hoisted(() => ({ userId: "owner" as string | null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => nav.pathname,
}));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => ({ signedIn: false }) }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: auth.userId ? { id: auth.userId } : null, getCurrentUserId: () => auth.userId }) }));

import { PalNavButton, palForNav } from "@/components/nav/PalNavButton";
import { DEFAULT_PAL_DRAFT, type PubPal } from "@/lib/pubPal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function pal(overrides: Partial<PubPal> = {}): PubPal {
  const now = "2026-10-04T12:00:00.000Z";
  return {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ownerId: "owner", name: "Ripley",
    appearance: DEFAULT_PAL_DRAFT.appearance, personality: DEFAULT_PAL_DRAFT.personality, voice: DEFAULT_PAL_DRAFT.voice,
    muted: false, hidden: false, proposalPreferences: {}, masteryPoints: 0, createdAt: now, updatedAt: now,
    ...overrides,
  } as PubPal;
}

function store(value: PubPal) {
  window.localStorage.setItem("pubmax_account_owner", "owner");
  window.localStorage.setItem("pubmax_pub_pal_v1", JSON.stringify(value));
}

let root: Root | null = null;
let host: HTMLElement;

async function render(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(element);
  });
  // The stored Pal is read after mount.
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  window.localStorage.clear();
  nav.pathname = "/tonight";
  auth.userId = "owner";
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.useRealTimers();
});

describe("the Pal's own door", () => {
  it("never wears a Pal another account left on this device", () => {
    expect(palForNav(pal(), "someone-else")).toBeNull();
    expect(palForNav(pal(), null)).toBeNull();
  });

  it("never paints the last account's Pal on the frame an account switch lands", async () => {
    store(pal());
    // Layout effects run after the DOM is written and before the door's own
    // read runs, so this sees exactly what the switch paints first.
    const painted: string[] = [];
    function Probe() {
      useLayoutEffect(() => {
        painted.push(document.querySelector("a.palTopBarDoor")?.getAttribute("aria-label") ?? "");
      });
      return null;
    }
    const tree = () => createElement(Fragment, null, createElement(PalNavButton, { pathname: "/tonight", className: "palTopBarDoor" }), createElement(Probe));
    await render(tree());
    await act(async () => root!.render(tree()));
    expect(painted.at(-1)).toBe("Pub Pal, Ripley");

    painted.length = 0;
    auth.userId = "someone-else";
    await act(async () => root!.render(tree()));
    expect(painted.length).toBeGreaterThan(0);
    expect(painted).not.toContain("Pub Pal, Ripley");
  });
});

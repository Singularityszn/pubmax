// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewerSession } from "@/components/auth/useViewerSession";
import type { SocialShellState } from "@/lib/socialShell";

const viewer = vi.hoisted(() => ({
  auth: { accountRevision: 0, identityResolved: false, user: null as { id: string } | null },
  session: {} as ViewerSession,
}));
const transport = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...props }: { href: string; children?: ReactNode; prefetch?: boolean }) => {
    const domProps = { ...props };
    delete domProps.prefetch;
    return createElement("a", { href, ...domProps }, children);
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => viewer.auth }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => viewer.session }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: transport.request }));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({ useSocialFriendsLaunch: () => true }));
vi.mock("@/lib/useLogInPublicDay", () => ({ useLogInPublicDay: () => null }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ subscribeDeviceIdentity: () => () => undefined }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/profile/HandleAvatar", () => ({ default: () => null }));
vi.mock("@/components/social/CrewsPanel", () => ({ default: () => null }));
vi.mock("@/components/social/CreatorListsLane", () => ({ default: () => null }));
vi.mock("@/components/social/PeopleDirectory", () => ({ default: () => null }));
vi.mock("@/app/discover/DiscoverPageClient", () => ({ DiscoverBody: () => null }));
vi.mock("@/app/social/SocialComposer", () => ({ default: () => null }));
vi.mock("@/app/social/SocialOutbox", () => ({ default: () => null }));
vi.mock("@/app/social/SocialTagInbox", () => ({ default: () => null }));

import SocialPageClient from "@/app/social/SocialPageClient";
import { SOCIAL_SIGNED_OUT_VALUE_LINE } from "@/lib/socialLaunch";

const posts = { valid: true as const, tab: "posts" as const, feed: "following" as const, area: null };
let host: HTMLDivElement;
let root: Root;
let style: HTMLStyleElement;

function setSession(phase: ViewerSession["phase"]): void {
  viewer.session = {
    phase,
    signedIn: phase === "signed-in",
    signedOut: phase === "signed-out",
    unresolved: phase === "unresolved",
  };
  viewer.auth.identityResolved = phase !== "unresolved";
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  viewer.auth.accountRevision = 0;
  viewer.auth.user = null;
  setSession("unresolved");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    throw new Error(`Unexpected public request: ${String(input)}`);
  }));
  transport.request.mockReset();
  // Apply the production stylesheet to the DOM consumer, without source assertions.
  style = document.createElement("style");
  style.textContent = readFileSync("app/social/social.css", "utf8");
  document.head.appendChild(style);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  style.remove();
  vi.unstubAllGlobals();
});

async function renderSocial(initialState: SocialShellState = posts, friendsLaunchEnabled = true): Promise<void> {
  await act(async () => {
    root.render(createElement(SocialPageClient, { initialState, friendsLaunchEnabled, rivalry: [], heritageCrawls: [] }));
  });
}

describe("Social Posts account resolution", () => {
  it("reserves the door's one line in one column before the account answers", async () => {
    await renderSocial();

    // Until the account answers, the posts tab reads one column.
    expect(host.querySelector('aside[aria-label="Social views"]')).toBeNull();
    const door = host.querySelector(".socialDoor")!;
    expect(door, "the posts tab paints one reading column while the account answers").not.toBeNull();
    expect(host.querySelector("main")?.classList.contains("socialPage--door")).toBe(true);
    const slot = door.querySelector('section[aria-label="Social posts"]');
    expect(slot, "the pending account must reserve the door's slot").not.toBeNull();
    const content = slot!.querySelector(".emptyState")!.parentElement!;
    const sizingContent = content.textContent;
    // The sizing copy is the same shape as the answer (a one-line title and
    // the value line) and names no door before the session answers. Only the
    // title waits: the value line reads the same for every reader, so it
    // paints with the document rather than when the session answers, which
    // made it /social's largest paint.
    expect(sizingContent).toContain(SOCIAL_SIGNED_OUT_VALUE_LINE);
    expect(sizingContent).not.toMatch(/sign in/i);
    expect(content.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(content.querySelector(".emptyStateTitle")!).visibility).toBe("hidden");
    expect(getComputedStyle(content.querySelector(".emptyStateLine")!).visibility).toBe("visible");
    expect(getComputedStyle(content).display).not.toBe("none");
    expect(getComputedStyle(content).position).not.toBe("absolute");
    const status = slot!.querySelector('[role="status"]')!;
    expect(status.getAttribute("aria-label")).toBe("Loading Social");
    expect(getComputedStyle(status.parentElement!).position).toBe("absolute");
    expect(host.querySelector('.screenPrimary button')?.hasAttribute("disabled")).toBe(true);
    expect(host.querySelector('a[href*="/login"]')).toBeNull();
    expect(transport.request).not.toHaveBeenCalled();
  });

  it.each([
    { initialState: posts, friendsLaunchEnabled: false },
    { initialState: { valid: true as const, tab: "discover" as const, feed: null, area: null }, friendsLaunchEnabled: true },
  ])("leaves rollback and discover without a Posts reservation: %s", async ({ initialState, friendsLaunchEnabled }) => {
    await renderSocial(initialState, friendsLaunchEnabled);
    expect(host.querySelector('section[aria-label="Social posts"]')).toBeNull();
    expect(host.querySelector('section[aria-label="Social preview posts"]')).toBeNull();
    expect(host.querySelector("#find-lot-title")).toBeNull();
    expect(transport.request).not.toHaveBeenCalled();
  });
});

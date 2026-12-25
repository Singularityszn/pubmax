// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const downloads = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/app/social/SocialLazy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/social/SocialLazy")>();
  const socialLazy: typeof actual.socialLazy = (load, label, loading, frame) => actual.socialLazy(
    label === "Video" ? () => downloads.load(load) : load, label, loading, frame,
  );
  return { socialLazy };
});
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...props }: { href: string; children?: ReactNode; prefetch?: boolean }) => {
    delete props.prefetch;
    return createElement("a", { href, ...props }, children);
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ accountRevision: 0, identityResolved: true, user: { id: "reader" } }) }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ accountRevision: 0, identityResolved: true, user: { id: "reader" } }) }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => ({ phase: "signed-in", signedIn: true, signedOut: false, unresolved: false }) }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ subscribeDeviceIdentity: () => () => undefined }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/profile/HandleAvatar", () => ({ default: () => null }));
vi.mock("@/components/social/CrewsPanel", () => ({ default: () => null }));
vi.mock("@/components/social/PubRankingPanel", () => ({ default: () => null }));
vi.mock("@/components/social/CreatorListsLane", () => ({ default: () => null }));
vi.mock("@/components/social/PeopleDirectory", () => ({ default: () => null }));
vi.mock("@/components/social/StarterPacks", () => ({ default: () => null }));
vi.mock("@/components/social/FindYourLot", () => ({ default: () => null }));
vi.mock("@/components/social/SocialPostActions", () => ({ default: () => null }));
vi.mock("@/components/founding/FoundersWallLink", () => ({ default: () => null }));
vi.mock("@/app/discover/DiscoverPageClient", () => ({ DiscoverBody: () => null }));
vi.mock("@/app/social/SocialOutbox", () => ({ default: () => null }));
vi.mock("@/app/social/SocialTagInbox", () => ({ default: () => null }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: vi.fn(async (url: string) => {
    if (url === "/api/social/access") return Response.json({ state: "verified" });
    if (url.startsWith("/api/social/interactions")) return Response.json({ items: [] });
    if (url.startsWith("/api/social/posts")) {
      const post = {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", body: "A night at the Lamb", createdAt: "2026-11-01T19:00:00Z",
        author: { handle: "alice" }, ownedByViewer: false, venueName: null, hashtags: [],
        visibility: "public", kind: "standard", photo: null, venueProjected: false,
        video: { url: "/reel.mp4", durationSeconds: 10, reviewState: "approved" },
      };
      return Response.json(url.includes("?view=shared")
        ? { post }
        : { posts: [post], nextCursor: null });
    }
    throw new Error(`Unexpected request: ${url}`);
  }),
}));

import { authedActionFetch } from "@/lib/authedFetch";
import SharedSocialPost from "@/components/social/SharedSocialPost";

it.each(["pending", "needs_review"] as const)("keeps held video gallery detail reachable without offering playback (%s)", async (moderationState) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const postId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  vi.mocked(authedActionFetch).mockResolvedValueOnce(Response.json({ post: {
    id: postId, body: "My clip awaiting review", moderationState, ownedByViewer: true,
    createdAt: "2026-11-01T19:00:00Z", author: { handle: "alice" }, hashtags: [],
    visibility: "public", kind: "standard", photo: null, venueProjected: false,
    video: { url: "/held.mp4", posterUrl: "/held.jpg", durationSeconds: 10, reviewState: "held" },
  } }));
  try {
    await act(async () => { root.render(<SharedSocialPost postId={postId} view="gallery" />); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(host.textContent).toContain("My clip awaiting review");
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/video.*unpublished/i);
    expect(host.querySelector("video, img, [aria-label='Watch full screen']")).toBeNull();
    expect(host.querySelector('a[href="/social"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("opens a shared clip with reduced motion, enables sound and restores its opener", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let loaded!: Promise<unknown>;
  downloads.load.mockReset().mockImplementation((load: () => Promise<unknown>) => {
    loaded = load();
    return loaded;
  });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const layer = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Reels"]');
  try {
    await act(async () => { root.render(<SharedSocialPost postId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" />); });
    await act(async () => { await vi.dynamicImportSettled(); });
    const opener = host.querySelector<HTMLButtonElement>('[aria-label="Watch full screen"]')!;
    expect(opener).not.toBeNull();
    expect(layer()).toBeNull();
    expect(downloads.load).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
    opener.focus();
    await act(async () => { opener.click(); });
    await act(async () => { await loaded; });
    expect(layer()).not.toBeNull();
    const video = layer()!.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("/reel.mp4");
    expect(layer()!.querySelectorAll("video")).toHaveLength(1);
    expect(play).not.toHaveBeenCalled();
    const playControl = layer()!.querySelector<HTMLButtonElement>('[aria-label="Play video"]')!;
    expect(playControl).not.toBeNull();
    await act(async () => { playControl.click(); });
    expect(play).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(true);
    await act(async () => { layer()!.querySelector<HTMLButtonElement>('[aria-label="Sound on"]')!.click(); });
    expect(video.muted).toBe(false);
    await act(async () => { layer()!.querySelector<HTMLButtonElement>('[aria-label="Sound off"]')!.click(); });
    expect(video.muted).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close reels");
    await act(async () => { layer()!.querySelector<HTMLButtonElement>('[aria-label="Close reels"]')!.click(); });
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(opener);
    await act(async () => { opener.click(); });
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(opener);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    play.mockRestore();
    vi.unstubAllGlobals();
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it.each([
  { code: "SOCIAL_ONBOARDING_REQUIRED", details: { gate: "onboarding_required" } },
  { code: "SOCIAL_ACCOUNT_SUSPENDED" },
])("keeps a refused shared post closed for $code $details", async (body) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(authedActionFetch).mockResolvedValueOnce(Response.json(body, { status: 403 }));
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SharedSocialPost postId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" />); });
    expect(host.textContent).toContain("This post is unavailable.");
    expect(host.textContent).not.toContain("A night at the Lamb");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

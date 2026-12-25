// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({ authedFetch: transport.read, authedActionFetch: transport.write }));

import SocialPostCard from "@/components/social/SocialPostCard";
import SocialMediaTiles from "@/components/social/SocialMediaTiles";
import type { SocialPostDTO } from "@/lib/socialPosts";

type Observation = { callback: IntersectionObserverCallback; target: Element | null; observer: IntersectionObserver };
let observations: Observation[];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const summary = () => Response.json({ summary: { cheered: false, saved: false, cheerCount: 3 } });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  transport.read.mockReset().mockImplementation(async () => summary());
  transport.write.mockReset().mockImplementation(async () => Response.json({ ok: true }));
  observations = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      const observer = this as unknown as IntersectionObserver;
      observations.push({ callback, target: null, observer });
    }
    observe(target: Element) { observations[observations.length - 1]!.target = target; }
    disconnect() {}
  });
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
});

const heldPhotoPost: SocialPostDTO = {
  id: "11111111-1111-4111-8111-111111111111", kind: "standard", visibility: "private",
  body: "My pub photo", area: null, hashtags: [], nameHidden: false,
  photo: { mediaId: "held-photo", altText: "Outside the pub" },
  moderationState: "needs_review", ownedByViewer: true, author: { handle: "alice" },
  venueId: null, venueName: null, venueProjected: false, commentPolicy: "open",
  featureRequest: null, revision: 0, mutationVersion: 0, editedAt: null,
  createdAt: "2026-11-20T18:00:00.000Z", updatedAt: "2026-11-20T18:00:00.000Z",
};

it.each(["pending", "needs_review"] as const)("replaces a held primary photo with an unpublished status in the grid and gallery (%s)", async (moderationState) => {
  const post = { ...heldPhotoPost, moderationState };
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [post] })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).toBeNull();
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(host.querySelector('a')?.getAttribute("href")).toBe(`/social?post=${post.id}&view=gallery`);

  await act(async () => root.render(createElement(SocialPostCard, { post })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).toBeNull();
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(host.textContent).toContain(post.body);

  await act(async () => root.render(createElement(SocialPostCard, { post: { ...post, moderationState: "approved" } })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).not.toBeNull();
  expect(host.querySelector('[role="status"]')).toBeNull();
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [{ ...post, moderationState: "approved" }] })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).not.toBeNull();
});

it.each(["pending", "needs_review"] as const)("withholds held video media and playback across tiles and cards (%s)", async (moderationState) => {
  const post: SocialPostDTO = {
    ...heldPhotoPost, photo: null, moderationState,
    video: {
      url: "/api/social/videos/held-video", posterUrl: "/api/social/videos/held-video?asset=poster",
      contentType: "video/mp4", durationSeconds: 10, reviewState: "approved",
    },
  };
  const onOpenVideo = vi.fn();
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [post] })));
  expect(host.querySelector("img, video, svg")).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(/video.*unpublished/i);
  expect(host.querySelector("a")?.getAttribute("href")).toBe(`/social?post=${post.id}&view=gallery`);

  await act(async () => root.render(createElement(SocialPostCard, { post, onOpenVideo })));
  expect(host.querySelector("video, [aria-label='Watch full screen']")).toBeNull();
  expect(host.querySelector(`img[src="${post.video!.posterUrl}"]`)).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(/video.*unpublished/i);
  expect(host.textContent).toContain(post.body);

  const approved = { ...post, moderationState: "approved" as const };
  await act(async () => root.render(createElement(SocialPostCard, { post: approved, onOpenVideo })));
  expect(host.querySelector("video")?.getAttribute("src")).toBe(post.video!.url);
  expect(host.querySelector("video")?.getAttribute("poster")).toBe(post.video!.posterUrl);
  const opener = host.querySelector<HTMLButtonElement>("[aria-label='Watch full screen']")!;
  await act(async () => opener.click());
  expect(onOpenVideo).toHaveBeenCalledWith(post.id, opener);
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [approved] })));
  expect(host.querySelector("img")?.getAttribute("src")).toBe(post.video!.posterUrl);
  expect(host.querySelector("svg")).not.toBeNull();
});

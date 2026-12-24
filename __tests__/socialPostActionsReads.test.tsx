// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({ authedFetch: transport.read, authedActionFetch: transport.write }));

import SocialPostActions from "@/components/social/SocialPostActions";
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

async function enter(observation: Observation) {
  await act(async () => observation.callback([
    { isIntersecting: true, target: observation.target } as IntersectionObserverEntry,
  ], observation.observer));
}

it("does not read offscreen summaries and enables the approaching row without duplicate reads", async () => {
  await act(async () => root.render(createElement("div", null,
    ...Array.from({ length: 20 }, (_, i) => createElement(SocialPostActions, { key: i, postId: `post-${i}` })),
  )));
  expect(transport.read).not.toHaveBeenCalled();
  const rows = host.querySelectorAll(".socialPostActions");
  expect(rows).toHaveLength(20);
  await enter(observations[0]!);
  expect(rows[0]!.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  expect(rows[1]!.querySelector<HTMLButtonElement>("button")!.disabled).toBe(true);
  await enter(observations[0]!);
  expect(transport.read).toHaveBeenCalledTimes(1);
});

it("ignores a queued intersection after the row leaves", async () => {
  await act(async () => root.render(createElement(SocialPostActions, { postId: "post-1" })));
  const observation = observations[0];
  await act(async () => root.render(null));
  if (observation) await enter(observation);
  expect(transport.read).not.toHaveBeenCalled();
});

it("keeps reaction reads working without IntersectionObserver", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  await act(async () => root.render(createElement(SocialPostActions, { postId: "post-1" })));
  expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
});

it("lets an approaching row retry a failed summary", async () => {
  transport.read.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await act(async () => root.render(createElement(SocialPostActions, { postId: "post-1" })));
  if (observations[0]) await enter(observations[0]);
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  expect(retry).not.toBeNull();
  await act(async () => retry.click());
  if (observations.length) await enter(observations[observations.length - 1]!);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
});

it("cheers a photo on a double tap and removes the cheer only through the button", async () => {
  await act(async () => root.render(createElement(SocialPostCard, {
    interactive: true,
    post: {
      id: "photo-post", kind: "standard", visibility: "public", body: "",
      area: null, hashtags: [], photo: { mediaId: "pub-photo", altText: "Outside the pub" },
      nameHidden: false, createdAt: "2026-11-20T18:00:00.000Z", editedAt: null,
      author: { handle: "alice" },
    },
  })));
  await enter(observations[0]!);
  const photo = host.querySelector('img[alt="Outside the pub"]')!;
  const cheer = host.querySelector<HTMLButtonElement>(".socialPostAction")!;
  const tap = () => photo.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

  await act(async () => { tap(); });
  expect(cheer.getAttribute("aria-pressed")).toBe("false");

  await act(async () => { tap(); });
  expect(cheer.getAttribute("aria-pressed")).toBe("true");
  expect(cheer.textContent).toBe("Cheers 4");

  await act(async () => { tap(); tap(); });
  expect(cheer.getAttribute("aria-pressed")).toBe("true");
  expect(transport.write).toHaveBeenCalledTimes(1);

  await act(async () => cheer.click());
  expect(cheer.getAttribute("aria-pressed")).toBe("false");
  expect(cheer.textContent).toBe("Cheers 3");
});

it("keeps an unsent comment and returns focus when Escape closes the sheet", async () => {
  transport.read.mockImplementation(async (url: string) =>
    url.includes("view=comments") ? Response.json({ items: [], nextCursor: null }) : summary());
  await act(async () => root.render(createElement(SocialPostActions, { postId: "post-1" })));
  const opener = host.querySelector<HTMLButtonElement>('[aria-label="Comment"]')!;
  opener.focus();
  await act(async () => opener.click());
  const sheet = document.querySelector<HTMLElement>(".socialCommentsSheet")!;
  const field = sheet.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "See you there");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(sheet.hidden).toBe(true);
  expect(document.activeElement).toBe(opener);
  await act(async () => opener.click());
  expect(sheet.hidden).toBe(false);
  expect(sheet.querySelector("input")!.value).toBe("See you there");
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

it("withholds a held primary carousel photo while retaining independently approved extra photos", async () => {
  const post = { ...heldPhotoPost, moderationState: "approved" as const, photo: { ...heldPhotoPost.photo!, moderationState: "needs_review" as const }, extraPhotos: [{
    mediaId: "approved-extra", altText: "Pub garden", slot: 2 as const,
    moderationState: "approved" as const, url: "/api/social/extra-photos/approved-extra",
  }] };
  await act(async () => root.render(createElement(SocialPostCard, { post })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).toBeNull();
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(host.querySelector('img[alt="Pub garden"]')?.getAttribute("src")).toBe("/api/social/extra-photos/approved-extra");
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [post] })));
  expect(host.querySelector('img[src="/api/social/media/held-photo"]')).toBeNull();
  expect(host.querySelector('img[src="/api/social/extra-photos/approved-extra"]')).not.toBeNull();
  await act(async () => root.render(createElement(SocialMediaTiles, { posts: [{ ...post, photo: null }] })));
  expect(host.querySelector('img[src="/api/social/extra-photos/approved-extra"]')).not.toBeNull();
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

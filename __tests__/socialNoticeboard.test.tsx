// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ request: vi.fn() }));
const actor = vi.hoisted(() => ({ id: "alice", revision: 1 }));
const composer = vi.hoisted(() => ({ save: null as null | ((post: SocialPostDTO) => void), outbox: null as null | ((post: SocialPostDTO) => void), edit: null as null | Partial<SocialPostDTO> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: actor.id }, accountRevision: actor.revision, identityResolved: true }) }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => ({ unresolved: false, signedIn: true, signedOut: false }) }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: transport.request }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ subscribeDeviceIdentity: () => () => undefined }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/social/CrewsPanel", () => ({ default: () => createElement("h2", null, "Your crews") }));
vi.mock("@/components/social/StarterPacks", () => ({ default: () => null }));
vi.mock("@/components/social/FindYourLot", () => ({ default: () => null }));
vi.mock("@/components/social/PeopleDirectory", () => ({ default: () => null }));
vi.mock("@/components/social/PubRankingPanel", () => ({ default: () => null }));
vi.mock("@/components/social/SocialPostCard", () => ({ default: ({ post, editor }: { post: { body: string }; editor?: React.ReactNode }) => createElement("article", { className: "socialPostCard" }, post.body, editor) }));
vi.mock("@/app/social/SocialPostEditor", () => ({ SocialPostEditor: ({ post, onSaved }: { post: { body: string }; onSaved: (post: unknown) => void }) =>
  createElement("button", { onClick: () => onSaved({ ...post, body: "Accepted edit", ...composer.edit }) }, "Save edit") }));
vi.mock("@/app/social/SocialComposer", () => ({ default: ({ onSaved }: { onSaved: (post: SocialPostDTO) => void }) => { composer.save = onSaved; return null; } }));
vi.mock("@/app/social/SocialTagInbox", () => ({ default: () => null }));
vi.mock("@/app/social/SocialOutbox", () => ({ default: ({ onPostChanged }: { onPostChanged: (post: SocialPostDTO) => void }) => { composer.outbox = onPostChanged; return null; } }));

import SocialPageClient from "@/app/social/SocialPageClient";
import { clearSurfaceCache, readSurfaceSnapshot, writeSurfaceSnapshot } from "@/lib/surfaceDataCache";
import type { SocialPostDTO } from "@/lib/socialPosts";
import type { SocialPostsShellState } from "@/lib/socialShell";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const feedPost = (body: string, hour: number): SocialPostDTO => ({
  id: body, body, createdAt: `2026-11-16T${String(hour).padStart(2, "0")}:00:00Z`, author: { handle: "bob" },
  ownedByViewer: false, venueName: null, hashtags: [], kind: "standard", visibility: "friends",
  area: null, venueId: null, venueProjected: false, commentPolicy: "open", photo: null,
  nameHidden: false, moderationState: "approved", featureRequest: null, revision: 0,
  mutationVersion: 0, editedAt: null, updatedAt: `2026-11-16T${String(hour).padStart(2, "0")}:00:00Z`,
});
function feedResponse<T extends { posts: Pick<SocialPostDTO, "id" | "createdAt">[]; nextCursor: string | null }>(page: T): Response {
  const last = page.posts.at(-1);
  return Response.json({ scannedThrough: last ? { id: last.id, createdAt: last.createdAt } : null, ...page });
}
async function mountFeed(initialState: SocialPostsShellState = { valid: true, tab: "posts", feed: "following", area: null }): Promise<void> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
  document.body.appendChild(host);
  await act(async () => root.render(createElement(SocialPageClient, {
    initialState, heritageCrawls: [],
  })));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  clearSurfaceCache();
  composer.edit = null;
  actor.id = "alice";
  actor.revision = 1;
});

it.each(["edit", "publish", "outbox edit", "edit during refresh"])("keeps all four pages after %s", async action => {
  let refreshing = false;
  let finish!: (response: Response) => void;
  transport.request.mockImplementation(async (href: string) => {
    if (href === "/api/social/access") return Response.json({ state: "verified", draftScope: "a".repeat(43), viewerHandle: "alice" });
    if (!href.startsWith("/api/social/posts")) return Response.json({ items: [] });
    if (refreshing) return new Promise<Response>(resolve => { finish = resolve; });
    const index = Number(new URL(href, "http://localhost").searchParams.get("cursor") ?? 0);
    return feedResponse({ posts: [{ ...feedPost(`Page ${index + 1}`, 16 - index), ownedByViewer: index === 3 }], nextCursor: String(index + 1) });
  });
  await mountFeed();
  for (let page = 0; page < 3; page += 1) {
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Load more")!.click());
  }
  if (action === "edit during refresh") {
    refreshing = true;
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Refresh posts")!.click());
  }

  await act(async () => {
    if (action === "publish") composer.save!(feedPost("Published post", 20));
    else if (action === "outbox edit") composer.outbox!({ ...feedPost("Accepted edit", 13), id: "Page 4", ownedByViewer: true });
    else host.querySelector<HTMLButtonElement>(".socialPostCard button")!.click();
  });
  if (action === "edit during refresh") {
    await act(async () => finish(feedResponse({ posts: [feedPost("Stale response", 16)], nextCursor: null })));
  }

  expect(host.querySelectorAll(".socialPostCard")).toHaveLength(4);
  expect(host.textContent).toContain(action === "publish" ? "Page 4" : "Accepted edit");
  expect(host.textContent).not.toContain("Stale response");
  expect([...host.querySelectorAll("button")].find(button => button.textContent === "Refresh posts")!.disabled).toBe(false);
});

it("ignores an edit acknowledgement from a previous committed actor", async () => {
  let hold = false;
  transport.request.mockImplementation(async (href: string) => {
    if (href === "/api/social/access") return Response.json({ state: "verified", draftScope: "a".repeat(43), viewerHandle: actor.id });
    if (hold) return new Promise<Response>(() => {});
    return feedResponse({ posts: [feedPost(`${actor.id} row`, 12)], nextCursor: null, items: [] });
  });
  await mountFeed();
  const pendingSave = composer.outbox!;
  actor.id = "other";
  actor.revision = 2;
  await act(async () => root.render(createElement(SocialPageClient, { initialState: { valid: true, tab: "posts", feed: "following", area: null }, heritageCrawls: [] })));
  const key = "social-posts:other:2:/api/social/posts?lane=following&limit=20";
  const before = readSurfaceSnapshot(key);
  expect(before).not.toBeNull();
  const departedKey = "social-posts:alice:1:/api/social/posts?lane=discover&limit=20";
  writeSurfaceSnapshot(departedKey, { posts: [feedPost("Alice detached row", 12)] }, Date.now(), { persist: false });
  const departedBefore = readSurfaceSnapshot(departedKey);
  hold = true;
  const requestsBeforeSave = transport.request.mock.calls.length;
  await act(async () => pendingSave({ ...feedPost("other row", 12), body: "Previous actor acknowledgement" }));
  expect(transport.request.mock.calls.length).toBe(requestsBeforeSave);
  expect(host.textContent).toContain("other row");
  expect(host.textContent).not.toContain("Previous actor acknowledgement");
  expect(readSurfaceSnapshot(key)).toEqual(before);
  expect(readSurfaceSnapshot(departedKey)).toEqual(departedBefore);
});

it("polls only the head, retains older pages and reports background failures politely", async () => {
  vi.useFakeTimers();
  try {
    let fail = false;
    let heads = 0;
    let tails = 0;
    transport.request.mockImplementation(async (href: string) => {
      if (href === "/api/social/access") return Response.json({ state: "verified", draftScope: "a".repeat(43), viewerHandle: "alice" });
      if (!href.startsWith("/api/social/posts")) return Response.json({ items: [] });
      if (href.includes("cursor=")) {
        tails++;
        return feedResponse({ posts: [feedPost(`Older ${tails}`, 12 - tails)], nextCursor: `older-${tails}` });
      }
      heads++;
      return fail ? Response.json({}, { status: 503 }) : feedResponse({ posts: [feedPost("Head", 12)], nextCursor: "older" });
    });
    await mountFeed();
    for (let n = 0; n < 2; n++) await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Load more")!.click());
    for (let n = 0; n < 4; n++) await act(async () => vi.advanceTimersByTime(15_000));
    expect(heads).toBe(5);
    expect(tails).toBe(2);
    expect(host.textContent).toContain("Older 2");
    const beforeHidden = heads;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(heads).toBe(beforeHidden);
    visibility.mockRestore();
    fail = true;
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(host.querySelector(".socialFeedInlineError")?.getAttribute("role")).toBe("status");
    const announcements = () => [...host.querySelectorAll('.socialFeed [role="status"], .socialFeed [role="alert"]')]
      .filter(node => node.textContent?.trim());
    expect(announcements()).toHaveLength(1);
    const beforeBackoff = heads;
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(heads).toBe(beforeBackoff);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Retry")!;
    await act(async () => retry.click());
    expect(announcements()).toHaveLength(1);
    expect(announcements()[0]?.getAttribute("role")).toBe("status");
    fail = false;
    await act(async () => retry.click());
    expect(host.querySelector(".socialFeedInlineError")).toBeNull();
  } finally { vi.useRealTimers(); }
});

it.each([401, 403, 503])("releases an error body once and preserves only authorised posts after %s", async status => {
  const cancel = vi.fn();
  transport.request.mockImplementation(async (href: string) => {
    if (href === "/api/social/access") return Response.json({ state: "verified", draftScope: "a".repeat(43), viewerHandle: "alice" });
    if (!href.startsWith("/api/social/posts")) return Response.json({ items: [] });
    if (href.includes("cursor=")) return new Response(new ReadableStream({ cancel }), { status });
    return feedResponse({ posts: [feedPost("Protected post", 12)], nextCursor: "older" });
  });
  await mountFeed();
  expect(host.querySelectorAll(".socialPostCard")).toHaveLength(1);

  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Load more")!.click());

  expect(cancel).toHaveBeenCalledTimes(1);
  expect(host.querySelectorAll(".socialPostCard")).toHaveLength(status === 503 ? 1 : 0);
  expect(host.textContent?.includes("Protected post")).toBe(status === 503);
  expect(host.textContent).not.toContain("No posts here yet");
});

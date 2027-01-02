// @vitest-environment jsdom

// A withdrawn account (banned in auth, or its Social account suspended) gets
// the same /api/profiles/<handle> answer as a handle nobody owns, so the page
// renders the same shell for both and never says the account existed.

import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/profile/PubmaxxAccountHub", () => ({
  default: () => createElement("div", null, "account hub"),
}));
vi.mock("@/components/wanted/WantedList", () => ({
  default: () => createElement("div", null, "wanted list"),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/SiteNavMore", () => ({ default: () => null }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }));
const route = vi.hoisted(() => ({ pathname: "/u/test" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => router,
  usePathname: () => route.pathname,
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => {
    void _prefetch;
    return createElement("a", { href, ...props }, children);
  },
}));

const session = vi.hoisted(() => ({
  user: null as { id: string } | null,
  handle: "",
  revision: 0,
  identityResolved: true,
  identityUnavailable: false,
  retryIdentity: vi.fn(),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    accountRevision: session.revision,
    user: session.user,
    handle: session.handle || null,
    configured: true,
    identityResolved: session.identityResolved,
    identityUnavailable: session.identityUnavailable,
    retryIdentity: session.retryIdentity,
    signOut: async () => undefined,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: session.user ? "signed-in" : "signed-out",
    signedIn: Boolean(session.user),
    signedOut: !session.user,
    unresolved: false,
  }),
}));
vi.mock("@/components/auth/useViewerHandle", () => ({
  useViewerHandle: () => (session.user ? session.handle : null),
}));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({
  useSocialFriendsLaunch: () => true,
  useSocialSurfaceName: () => "Social",
}));
const accessToken = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock("@/lib/authClient", () => ({ getAccessToken: accessToken }));

import ProfilePageClient from "@/app/u/[handle]/ProfilePageClient";
import { publishAuthActionState } from "@/lib/authedFetch";
import { clearSurfaceCache, loadSurfaceJson, writeSurfaceSnapshot } from "@/lib/surfaceDataCache";
import { defined } from "@/__tests__/helpers/defined";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const LIVE_PROFILE = {
  id: "22222222-2222-4222-8222-222222222222",
  handle: "alice_pints",
  displayName: "Alice",
  visibility: "public",
  createdAt: "2026-06-01T12:00:00.000Z",
  updatedAt: "2026-08-10T09:00:00.000Z",
};

function profileAnswer(handle: string, headers: Headers): Response {
  const ownerProfile = handle === "suspendedbob" &&
    session.user?.id === "user-suspended" &&
    headers.get("authorization") === "Bearer token"
    ? { ...LIVE_PROFILE, handle: "suspendedbob", displayName: "Bob" }
    : null;
  return json({
    profile: handle === "alice_pints" ? LIVE_PROFILE : ownerProfile,
    projection: "full",
    socialLinks: [],
    counts: { followers: 0, following: 0 },
    viewerFollowing: false,
    followsViewer: false,
  });
}

let host: HTMLElement;
let root: Root;
let profileReadFails = false;
let aliasResponse: Promise<Response> | null = null;
let aliasNetworkFails = false;
let profileResponse: Promise<Response> | null = null;

async function visit(handle: string): Promise<string> {
  let threw: unknown;
  await act(async () => {
    try {
      root.render(
        createElement(
          Suspense,
          { fallback: null },
          createElement(ProfilePageClient, { handle }),
        ),
      );
    } catch (error) {
      threw = error;
    }
  });
  if (threw) throw threw;
  return host.textContent ?? "";
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  session.user = null;
  route.pathname = "/u/test";
  session.handle = "";
  session.revision = 0;
  session.identityResolved = true;
  session.identityUnavailable = false;
  session.retryIdentity.mockReset();
  accessToken.mockReset().mockResolvedValue("token");
  router.replace.mockClear();
  profileReadFails = false;
  aliasResponse = null;
  aliasNetworkFails = false;
  profileResponse = null;
  clearSurfaceCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const profileMatch = /^\/api\/profiles\/([^/]+)$/.exec(url.pathname);
      if (profileMatch) {
        if (profileReadFails) return json({ error: "Unavailable" }, 503);
        if (profileResponse) return profileResponse;
        return profileAnswer(decodeURIComponent(defined(profileMatch[1])), new Headers(init?.headers));
      }
      if (url.pathname === "/api/identity/handle/resolve") {
        if (aliasNetworkFails) throw new Error("offline");
        if (aliasResponse) return aliasResponse;
        return json({ error: { code: "NOT_FOUND", message: "Profile not found." } }, 404);
      }
      if (url.pathname === "/api/pint-drops") return json({ drops: [] });
      if (url.pathname === "/api/crawls") return json({ crawls: [], total: 0 });
      return json({});
    }),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a withdrawn account's public profile page", () => {
  it.each(["confirmed", "counts failed", "connection lost", "unreadable", "not saved"])("rechecks the private card after unfollow (%s)", async (response) => {
    session.user = { id: "viewer" };
    session.handle = "bob_bitter";
    const original = globalThis.fetch;
    let followed = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/profiles/alice_pints/follow") {
        if (response === "not saved") return json({}, 503);
        followed = false;
        if (response === "counts failed") return json({}, 503);
        if (response === "connection lost") throw new TypeError("connection closed");
        if (response === "unreadable") return new Response("{");
        return json({ following: false, counts: { followers: 0, following: 1 } });
      }
      if (path === "/api/profiles/alice_pints") {
        return followed ? json({
          profile: { ...LIVE_PROFILE, visibility: "private", bio: "Friday quiz with the crew" },
          projection: "full", viewerFollowing: true, followsViewer: true,
        }) : json({}, 503);
      }
      return original(input, init);
    }));
    expect(await visit("alice_pints")).toContain("Friday quiz with the crew");
    const unfollow = host.querySelector<HTMLButtonElement>("button.followBtn");
    if (!unfollow) throw new Error("Missing follow control");
    publishAuthActionState({ status: "signed-in", identityResolved: true });
    try {
      await act(async () => unfollow.click());
    } finally {
      publishAuthActionState({ status: "unknown", identityResolved: false });
    }
    if (response === "not saved") {
      expect(host.textContent).toContain("Friday quiz with the crew");
      expect(host.querySelector(".followError")?.textContent).toContain("Try again");
    } else {
      expect(followed).toBe(false);
      expect(host.textContent).not.toContain("Friday quiz with the crew");
    }
  });

  it.each([
    { from: "alice_pints", to: "bob_bitter" },
    { from: "bob_bitter", to: "alice_pints" },
  ])("removes $from's crawl links when $to's read fails and recovers on retry", async ({ from, to }) => {
    let failed = true;
    const previousFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const profileHandle = /^\/api\/profiles\/([^/]+)$/.exec(url.pathname)?.[1];
      if (profileHandle === from || profileHandle === to) {
        return json({
          profile: { ...LIVE_PROFILE, handle: profileHandle, displayName: profileHandle },
          projection: "full",
          socialLinks: [],
          counts: { followers: 0, following: 0 },
          viewerFollowing: false,
          followsViewer: false,
        });
      }
      if (url.pathname === "/api/crawls") {
        const author = url.searchParams.get("author");
        if (author === to && failed) return json({}, 429);
        return json({
          count: author === from ? 11 : 1,
          hasMore: author === from,
          crawls: [{ slug: `${author}-walk`, title: `${author}'s walk`, stops: 2 }],
        });
      }
      if (url.pathname === "/api/pint-drops") return json({ drops: [], passportAreas: [] });
      return previousFetch(input, init);
    }));

    await visit(from);
    expect(host.querySelector(`a[href="/crawls/${from}-walk"]`)).not.toBeNull();
    expect(host.textContent).toContain("Show more crawls");

    await visit(to);
    const message = "Couldn't load public crawls.";
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain(message);
    });
    expect(host.querySelector(`a[href="/crawls/${from}-walk"]`)).toBeNull();
    expect(host.textContent).not.toContain("Show more crawls");

    failed = false;
    const failure = Array.from(host.querySelectorAll(".emptyState"))
      .find((element) => element.textContent?.includes(message));
    await act(async () => defined(failure?.querySelector<HTMLButtonElement>("button") ?? undefined).click());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(`a[href="/crawls/${to}-walk"]`)).not.toBeNull();
    });
    expect(host.querySelector(`a[href="/crawls/${from}-walk"]`)).toBeNull();
    expect(host.textContent).not.toContain(message);
  });

  it.each([
    { lane: "saved venues", path: "/api/saved-pubs", own: false, answer: { saved: [{ venueId: "retry-arms", venueName: "The Retry Arms", venueMapUrl: "/map?sel=retry-arms", listType: "Favourites" }] }, result: "The Retry Arms" },
    { lane: "followed lists", path: "/api/saved-pubs/list-follows", own: false, answer: { followedLists: [{ ownerHandle: "sam", listType: "Retry List" }] }, result: "Retry List" },
    { lane: "public crawls", path: "/api/crawls", own: false, answer: { count: 1, crawls: [{ slug: "retry", title: "Retry crawl", stops: 2 }] }, result: "Retry crawl" },
    { lane: "your unlisted crawls", path: "/api/crawls", own: true, answer: { ownCount: 1, unlistedTotal: 1, unlisted: [{ slug: "retry-hidden", title: "Retry hidden crawl", stops: 2 }] }, result: "Retry hidden crawl" },
    { lane: "this profile", path: "/api/profiles/alice_pints", own: false, answer: { profile: { ...LIVE_PROFILE, displayName: "Alice recovered" }, projection: "full" }, result: "Alice recovered" },
  ])("preserves a failed $lane read and recovers on retry", async ({ lane, path, own, answer, result }) => {
    session.user = { id: "owner-1" };
    session.handle = "alice_pints";
    let failed = true;
    let finishRetry: ((response: Response) => void) | undefined;
    const previousFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const matches = url.pathname === path && (path !== "/api/crawls" || (url.searchParams.get("scope") === "own") === own);
      if (matches) {
        if (failed) return json({}, 429);
        return new Promise<Response>((resolve) => { finishRetry = resolve; });
      }
      if (url.pathname === "/api/pint-drops") return json({ drops: [], passportAreas: [] });
      return previousFetch(input, init);
    }));
    await visit("alice_pints");
    const message = `Couldn't load ${lane}.`;
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain(message);
    });
    if (lane === "saved venues") expect(host.textContent).not.toContain("No saved pubs yet.");
    const failure = Array.from(host.querySelectorAll(".emptyState"))
      .find((element) => element.textContent?.includes(message));
    failed = false;
    await act(async () => defined(failure?.querySelector<HTMLButtonElement>("button") ?? undefined).click());
    await act(async () => { await vi.waitFor(() => expect(finishRetry).toBeDefined()); });
    expect(host.textContent).toContain(message);
    await act(async () => defined(finishRetry)(json(answer)));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain(result);
    });
    expect(host.textContent).not.toContain(message);
  });

  it("does not present empty pint statistics when the read fails, and retries", async () => {
    let failed = true;
    const previousFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/pint-drops") return failed ? json({}, 429) : json({ drops: [], passportAreas: [] });
      return previousFetch(input, init);
    }));

    await visit("alice_pints");
    await vi.waitFor(() => expect(host.textContent).toContain("Couldn't load your pints."));
    const header = () => defined(host.querySelector(".profileHeader") ?? undefined);
    expect(header().textContent).not.toContain("Prices logged");
    expect(header().textContent).not.toContain("Cheapest pint");
    expect(header().querySelector(".firstActionsRow")).toBeNull();

    failed = false;
    const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Retry");
    await act(async () => defined(retry).click());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).not.toContain("Couldn't load your pints.");
    });
    expect(header().textContent).not.toContain("None yet");
  });

  it.each([
    { rejects: false, cached: false },
    { rejects: true, cached: false },
    { rejects: false, cached: true },
    { rejects: true, cached: true },
  ])("shows a public profile without viewer credentials (rejects: $rejects, cached: $cached)", async ({ rejects, cached }) => {
    session.user = { id: "viewer-bob" };
    session.handle = "bob_bitter";
    if (rejects) accessToken.mockRejectedValue(new Error("Session unavailable"));
    else accessToken.mockResolvedValue(null);
    let finish: ((response: Response) => void) | undefined;
    if (cached) {
      writeSurfaceSnapshot("/api/profiles/alice_pints?viewer=bob_bitter", await profileAnswer("alice_pints", new Headers()).json());
      profileResponse = new Promise((resolve) => { finish = resolve; });
    }

    const text = await visit("alice_pints");

    expect(host.querySelector("h1")?.textContent).toBe("Alice");
    expect(text).not.toContain("Couldn’t load this profile");
    expect(text).not.toContain("isn’t taken");
    expect(host.querySelector('a[href="/u/you"]')).toBeNull();

    if (finish) await act(async () => { defined(finish)(profileAnswer("alice_pints", new Headers())); });
  });

  it("does not reuse an anonymous in-flight absence for an owner read", async () => {
    session.user = { id: "user-suspended" };
    session.handle = "suspendedbob";
    let finish!: (response: Response) => void;
    let anonymousRead!: Promise<unknown>;
    await act(async () => {
      anonymousRead = loadSurfaceJson("/api/profiles/suspendedbob?viewer=suspendedbob", {
        fetchImpl: () => new Promise((resolve) => { finish = resolve; }),
      }, () => {});
    });

    const text = await visit("suspendedbob");
    await act(async () => {
      finish(json({ profile: null }));
      await anonymousRead;
    });
    expect(text).toContain("Bob");
    expect(host.textContent).toContain("Edit profile");
    expect(host.textContent).not.toContain("isn’t taken");
  });

  it.each(["account", "handle", "viewer"])(
    "withholds the previous private card across a %s boundary",
    async (boundary) => {
      session.user = { id: "viewer-bob" };
      session.handle = "bob_bitter";
      profileResponse = Promise.resolve(json({
        profile: { ...LIVE_PROFILE, visibility: "private", bio: "For friends only" },
        projection: "full",
      }));
      expect(await visit("alice_pints")).toContain("For friends only");

      let finish!: (response: Response) => void;
      profileResponse = new Promise((resolve) => { finish = resolve; });
      if (boundary === "account") {
        session.user = { id: "viewer-charlie" };
        session.revision += 1;
        clearSurfaceCache();
      }
      if (boundary === "viewer") session.handle = "charlie_cider";
      const handle = boundary === "handle" ? "charlie_cider" : "alice_pints";

      const pending = await visit(handle);
      expect(pending).toContain("Loading profile");
      expect(pending).not.toContain("For friends only");
      expect(pending).not.toContain("Alice");
      expect(pending).not.toContain("isn’t taken");
      expect(host.querySelector('[data-primary-action]')).toBeNull();

      await act(async () => {
        finish(json({
          profile: { ...LIVE_PROFILE, handle, visibility: "private" },
          projection: "limited",
        }));
      });
      expect(host.querySelector("h1")?.textContent).toBe("Alice");
      expect(host.textContent).not.toContain("For friends only");
      expect(host.textContent).not.toContain("isn’t taken");
      expect(host.querySelector("#saved-pubs")).toBeNull();
    },
  );

  it("offers a claim only after the alias read confirms absence", async () => {
    let finish!: (response: Response) => void;
    aliasResponse = new Promise((resolve) => { finish = resolve; });
    expect(await visit("nobody-here-xyz")).not.toContain("isn’t taken");

    await act(async () => { finish(json({ code: "NOT_FOUND" }, 404)); });

    expect(host.textContent).toContain("@nobodyherexyz isn’t taken");
  });

  it.each(["unavailable", "network", "malformed"])(
    "does not offer a claim when alias resolution is %s",
    async (failure) => {
      aliasResponse = failure === "unavailable"
        ? Promise.resolve(json({ code: "STORE_UNAVAILABLE" }, 503))
        : failure === "malformed"
          ? Promise.resolve(new Response("{"))
          : null;
      aliasNetworkFails = failure === "network";
      const text = await visit("old_alice");

      expect(text).toContain("Couldn’t load this profile");
      expect(text).not.toContain("isn’t taken");
      expect(host.querySelector('a[href="/u/you"]')).toBeNull();
    },
  );

  it("does not offer a claimed canonical handle when its profile row is missing", async () => {
    aliasResponse = Promise.resolve(json({ status: "live", currentHandle: "claimedbob", redirect: false }));
    expect(await visit("claimedbob")).toContain("Couldn’t load this profile");
    expect(host.querySelector('a[href="/u/you"]')).toBeNull();
  });

  it("keeps a departed alias reserved", async () => {
    aliasResponse = Promise.resolve(json({ status: "gone" }));
    expect(await visit("departedbob")).toContain("Profile unavailable");
    expect(host.querySelector('a[href="/u/you"]')).toBeNull();
  });

  it("calls notFound for a policy-blocked handle", async () => {
    await expect(visit("karansdad")).rejects.toThrow("notFound");
  });
});

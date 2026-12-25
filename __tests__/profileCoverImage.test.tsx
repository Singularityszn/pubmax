// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Session, User } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ token: "owner-token" as string | null, session: null as Session | null }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => auth.token }));

import { AuthContext, useAuth, type AuthContextValue } from "@/components/auth/authContext";
import ProfileCoverCarousel from "@/components/profile/ProfileCoverCarousel";
import ProfileCoverImage from "@/components/profile/ProfileCoverImage";
import { publishAuthActionState } from "@/lib/authedFetch";
import { readProviderAccountRevision, readProviderAuthState, setProviderAuthState, setProviderIdentity, type ProviderAuthState } from "@/lib/authProviderRevision";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

const COVER = "/api/cover/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222";
let root: Root;
let container: HTMLDivElement;
const fetchCover = vi.fn<typeof fetch>();
const makeBlobUrl = vi.fn(() => "blob:approved-cover");
const releaseBlobUrl = vi.fn();

function AuthFixture({ userId, providerAuthState, children }: {
  userId: string | null;
  providerAuthState?: ProviderAuthState;
  children?: ReactNode;
}) {
  const defaults = useAuth();
  const value: AuthContextValue = {
    ...defaults,
    session: auth.session,
    user: userId ? ({ id: userId } as User) : null,
    identityResolved: true,
    accountRevision: readProviderAccountRevision(),
    providerAuthState: providerAuthState ?? (userId ? "authenticated" : "signed-out"),
    supabaseAuthState: readProviderAuthState("supabase"),
  };
  return createElement(AuthContext.Provider, { value }, children);
}

async function render(userId: string | null = "owner", src = COVER, direct = false): Promise<void> {
  await act(async () => {
    root.render(createElement(AuthFixture, { userId },
      direct
        ? createElement(ProfileCoverImage, { src, alt: "Cover", width: 1200, height: 360 })
        : createElement(ProfileCoverCarousel, { covers: [src] })));
  });
}

function switchAccount(userId: string | null): void {
  auth.token = userId ? `${userId}-token` : null;
  setProviderIdentity("supabase", userId);
  setProviderAuthState("supabase", userId ? "authenticated" : "signed-out");
  publishAuthActionState({ status: userId ? "signed-in" : "signed-out", identityResolved: true });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  auth.token = "owner-token";
  auth.session = null;
  clearSurfaceCache();
  setProviderIdentity("supabase", "owner");
  setProviderAuthState("supabase", "authenticated");
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  fetchCover.mockReset().mockImplementation(async () => new Response("approved bytes", { headers: { "Content-Type": "image/jpeg" } }));
  makeBlobUrl.mockClear();
  releaseBlobUrl.mockClear();
  vi.stubGlobal("fetch", fetchCover);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = makeBlobUrl;
    static revokeObjectURL = releaseBlobUrl;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setProviderIdentity("supabase", null);
  setProviderAuthState("supabase", "signed-out");
  publishAuthActionState({ status: "signed-out", identityResolved: true });
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearSurfaceCache();
});

describe("private cover rendering", () => {
  it("renders an owner's cover with the bearer transport, not an unsigned image request", async () => {
    await render();
    expect(fetchCover).toHaveBeenCalledTimes(1);
    const [input, init] = fetchCover.mock.calls[0]!;
    expect(input).toBe(COVER);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer owner-token");
    expect(init?.cache).toBe("no-store");
    expect(init?.redirect).toBe("error");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:approved-cover");
    expect(container.querySelector("img")?.getAttribute("data-cover-src")).toBe(COVER);
  });

  it("clears private bytes on sign-out while an anonymous request is still pending", async () => {
    await render("owner", COVER, true);
    fetchCover.mockImplementationOnce(() => new Promise(() => {}));
    switchAccount(null);
    await render(null, COVER, true);
    expect(container.querySelector("img")).toBeNull();
    expect(releaseBlobUrl).toHaveBeenCalledWith("blob:approved-cover");
    expect(makeBlobUrl).toHaveBeenCalledTimes(1);
  });

  it("does not expose an old account's body that finishes after an account change", async () => {
    let resolveBody!: (body: Blob) => void;
    const delayed = new Response("old account bytes");
    vi.spyOn(delayed, "blob").mockImplementation(() => new Promise((resolve) => { resolveBody = resolve; }));
    fetchCover.mockResolvedValueOnce(delayed);
    await render("owner", COVER, true);
    expect(container.querySelector("img")).toBeNull();
    const oldSignal = fetchCover.mock.calls[0]![1]!.signal;
    switchAccount("mate");
    await render("mate", COVER, true);
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => resolveBody(new Blob(["old account bytes"])));
    expect(makeBlobUrl).toHaveBeenCalledTimes(1);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:approved-cover");
  });

  it.each([true, false])("loads a public cover without auth when the provider is unavailable (direct: %s)", async (direct) => {
    switchAccount(null);
    setProviderAuthState("supabase", "unavailable");
    publishAuthActionState({ status: "unknown", identityResolved: false });
    auth.token = "stale-token";
    await act(async () => root.render(createElement(AuthFixture,
      { userId: null, providerAuthState: "unavailable" },
      direct
        ? createElement(ProfileCoverImage, { src: COVER, alt: "Cover", width: 1200, height: 360 })
        : createElement(ProfileCoverCarousel, { covers: [COVER] }))));
    expect(fetchCover).toHaveBeenCalledTimes(1);
    expect(fetchCover.mock.calls[0]![0]).toBe(COVER);
    expect(new Headers(fetchCover.mock.calls[0]![1]?.headers).get("Authorization")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:approved-cover");
  });

  it.each([true, false])("waits for an unresolved session, then loads a public cover when it fails (direct: %s)", async (direct) => {
    switchAccount(null);
    setProviderAuthState("supabase", "unresolved");
    publishAuthActionState({ status: "unknown", identityResolved: false });
    auth.token = "stale-token";
    const view = (providerAuthState: "unresolved" | "unavailable") => createElement(AuthFixture,
      { userId: null, providerAuthState },
      direct
        ? createElement(ProfileCoverImage, { src: COVER, alt: "Cover", width: 1200, height: 360 })
        : createElement(ProfileCoverCarousel, { covers: [COVER] }));
    await act(async () => root.render(view("unresolved")));
    expect(fetchCover).not.toHaveBeenCalled();

    await act(async () => {
      setProviderAuthState("supabase", "unavailable");
      root.render(view("unavailable"));
    });
    expect(fetchCover).toHaveBeenCalledTimes(1);
    expect(fetchCover.mock.calls[0]![0]).toBe(COVER);
    expect(new Headers(fetchCover.mock.calls[0]![1]?.headers).get("Authorization")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:approved-cover");
  });

  it("removes a cover whose visibility was withdrawn and does not show it to the next reader's refusal", async () => {
    vi.useFakeTimers();
    await render();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:approved-cover");
    fetchCover.mockImplementation(async () => new Response("Not found", { status: 404 }));
    switchAccount("stranger");
    await render("stranger");
    expect(container.querySelector("img")).toBeNull();
    expect(releaseBlobUrl).toHaveBeenCalledWith("blob:approved-cover");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(container.querySelector(".profileCoverFrames")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it.each([
    "https://other.test/api/cover/p/g",
    "//other.test/api/cover/p/g",
    "/api/avatar/p/g",
    "/api/cover/../secret",
    "/api/cover/%2e%2e/secret",
    `${COVER}?redirect=other`,
    `${COVER}#fragment`,
  ])("never sends a token outside a canonical cover path: %s", async (src) => {
    await render("owner", src, true);
    expect(fetchCover).not.toHaveBeenCalled();
    expect(makeBlobUrl).not.toHaveBeenCalled();
    expect(container.querySelector("img")).toBeNull();
  });
});

// @vitest-environment jsdom

import { NextRequest, type NextFetchEvent } from "next/server";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const accounts = vi.hoisted(() => {
  const store = { down: false };
  const reach = () => {
    if (store.down) throw new Error("fake store down");
  };
  return {
    store,
    withdrawn: vi.fn(async (handles: readonly string[]): Promise<ReadonlySet<string>> => (reach(), new Set(handles))),
    resolve: vi.fn(async () => (reach(), null)),
    getByHandle: vi.fn(async () => (reach(), null)),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/accountPublicAccess.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/accountPublicAccess.server")>()),
  withdrawnHandles: accounts.withdrawn,
}));
vi.mock("@/lib/profileStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/profileStore")>()),
  profileStore: () => ({ getByHandle: accounts.getByHandle }),
}));
vi.mock("@/lib/identityHandleStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identityHandleStore")>()),
  identityHandleStore: () => ({ resolve: accounts.resolve }),
}));

import BeenPage, { generateMetadata as beenMetadata } from "@/app/u/[handle]/been/[token]/page";
import BoroughsPage, { generateMetadata as boroughsMetadata } from "@/app/u/[handle]/boroughs/[token]/page";
import TopTenPage, { generateMetadata as topTenMetadata } from "@/app/u/[handle]/top-ten/[token]/page";
import { mintBeenCardShare } from "@/lib/beenCardShare.server";
import { mintBoroughBingoShare } from "@/lib/boroughBingoShare.server";
import { mintTopTenShare } from "@/lib/passportTopTenShare.server";
import { proxy } from "@/proxy";

type Params = { params: Promise<{ handle: string; token: string }> };

const CARDS = [
  { kind: "been", token: () => mintBeenCardShare("fake", 12, null), Page: BeenPage, metadata: beenMetadata },
  { kind: "boroughs", token: () => mintBoroughBingoShare("fake", 11), Page: BoroughsPage, metadata: boroughsMetadata },
  { kind: "top-ten", token: () => mintTopTenShare("fake", ["fake-venue"]), Page: TopTenPage, metadata: topTenMetadata },
] as const;

async function open(path: string) {
  const response = await proxy(
    new NextRequest(`https://pubmaxxing.com${path}`, { headers: { host: "pubmaxxing.com" } }),
    {} as NextFetchEvent,
  );
  const rewritten = response?.headers.get("x-middleware-rewrite");
  return { response, rewrittenTo: rewritten ? new URL(rewritten, "https://pubmaxxing.com").pathname : null };
}

function expectNoAccountRead() {
  expect(accounts.withdrawn).not.toHaveBeenCalled();
  expect(accounts.resolve).not.toHaveBeenCalled();
  expect(accounts.getByHandle).not.toHaveBeenCalled();
}

afterEach(() => {
  accounts.store.down = false;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the proxy on a share card link", () => {
  it.each(CARDS)("rewrites a forged $kind link to the 404 page without reading an account", async ({ kind }) => {
    const { response, rewrittenTo } = await open(`/u/fake/${kind}/fake`);
    expect(rewrittenTo).toBe("/_unrouted");
    expect(response?.headers.get("Content-Security-Policy")).toBeTruthy();
    expectNoAccountRead();
  });

  it.each(CARDS)("rejects a $kind token signed for another handle", async ({ kind, token }) => {
    expect((await open(`/u/other/${kind}/${encodeURIComponent(token())}`)).rewrittenTo).toBe("/_unrouted");
  });

  it.each(CARDS)("hands a signed $kind link to the page without reading an account", async ({ kind, token }) => {
    expect((await open(`/u/fake/${kind}/${encodeURIComponent(token())}`)).rewrittenTo).toBeNull();
    expectNoAccountRead();
  });

  it.each(CARDS)("leaves a $kind link to the page when the key is the process's own", async ({ kind }) => {
    vi.stubEnv("PLAN_IDEMPOTENCY_SECRET", "");
    vi.stubEnv("RATE_LIMIT_SALT", "");
    expect((await open(`/u/fake/${kind}/fake`)).rewrittenTo).toBeNull();
  });
});

describe("the page for a signed share card", () => {
  it.each(CARDS)("the $kind page says so in a visible body and stays out of search", async ({ token, Page, metadata }) => {
    const props: Params = { params: Promise.resolve({ handle: "fake", token: token() }) };

    expect((await metadata(props)).robots).toMatchObject({ index: false });

    const body = document.createElement("div");
    body.innerHTML = renderToStaticMarkup((await Page(props)) as ReactElement);
    const main = body.querySelector("main");
    expect(main?.querySelector("h1")?.textContent?.trim()).toBeTruthy();
    expect(main?.querySelector('a[href="/map"]')?.textContent?.trim()).toBeTruthy();
  });

  it.each(CARDS)("the $kind page fails on a store error instead of saying the card left", async ({ token, Page, metadata }) => {
    const props: Params = { params: Promise.resolve({ handle: "fake", token: token() }) };
    accounts.store.down = true;

    await expect(metadata(props)).rejects.toThrow("fake store down");
    await expect(Page(props)).rejects.toThrow("fake store down");
  });
});

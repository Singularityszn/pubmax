import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  rivalry: vi.fn(async () => [{ city: "London" }]),
  heritage: vi.fn(async () => [{ id: "crawl-1" }]),
}));

const viewer = vi.hoisted(() => ({
  signedIn: false,
  signedOut: true,
  handle: null as string | null,
  server: "signed_out",
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));

vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    signedIn: viewer.signedIn,
    signedOut: viewer.signedOut,
    unresolved: false,
  }),
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    handle: viewer.handle,
    identityResolved: true,
    identityUnavailable: false,
    retryIdentity: () => undefined,
  }),
}));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

vi.mock("@/lib/socialAccountState.server", () => ({
  readSocialAccountState: async () => viewer.server,
}));

vi.mock("@/lib/cityRivalry", () => ({
  buildCityRivalrySnapshot: reads.rivalry,
}));

vi.mock("@/lib/heritageCrawls", () => ({
  loadHeritageCrawls: reads.heritage,
}));

vi.mock("@/lib/socialAlternatives.server", () => ({
  loadSocialAlternatives: async () => undefined,
}));

vi.mock("@/app/social/SocialPageClient", () => ({
  default: ({ rivalry, heritageCrawls }: { rivalry: unknown[]; heritageCrawls: unknown[] }) =>
    createElement("output", null, JSON.stringify({ rivalry, heritageCrawls })),
}));

import SocialPage from "@/app/social/page";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  Object.assign(viewer, { signedIn: false, signedOut: true, handle: null, server: "signed_out" });
  reads.rivalry.mockClear();
  reads.heritage.mockClear();
});

async function renderPage(search: Record<string, string> = {}): Promise<string> {
  const element = await SocialPage({ searchParams: Promise.resolve(search) });
  return renderToStaticMarkup(element);
}

describe("Social server rollback boundary", () => {
  it("does not load discover data when rollback is active", async () => {
    const html = await renderPage({ tab: "discover" });

    expect(reads.rivalry).not.toHaveBeenCalled();
    expect(reads.heritage).not.toHaveBeenCalled();
    expect(html).toContain("{&quot;rivalry&quot;:[],&quot;heritageCrawls&quot;:[]}");
  });
});

describe("Social discover access", () => {
  beforeEach(() => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "1");
  });

  it("asks a signed-out visitor to sign in and return to Pubs and pints", async () => {
    const html = await renderPage({ tab: "discover" });

    expect(html).toContain("Sign in to use Social");
    expect(html).toContain('href="/login?mode=signin&amp;from=%2Fsocial%3Ftab%3Ddiscover"');
    expect(html).not.toContain("crawl-1");
  });

  it("asks a signed-in account without a handle to create one first", async () => {
    Object.assign(viewer, { signedIn: true, signedOut: false, handle: null, server: "needs_handle" });
    const html = await renderPage({ tab: "discover" });

    expect(html).toContain("Create your handle");
    expect(html).toContain('href="/u/you?returnTo=%2Fsocial%3Ftab%3Ddiscover"');
    expect(html).not.toContain("crawl-1");
  });

  it("shows Pubs and pints to a claimed account", async () => {
    Object.assign(viewer, { signedIn: true, signedOut: false, handle: "pintfan", server: "ready" });
    const html = await renderPage({ tab: "discover" });

    expect(html).not.toContain("Sign in to use Social");
    expect(html).toContain("crawl-1");
  });
});

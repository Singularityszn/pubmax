// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  rivalry: vi.fn(async () => []),
  heritage: vi.fn(async () => []),
}));

const viewer = vi.hoisted(() => ({
  signedIn: false,
  signedOut: true,
  handle: null as string | null,
  server: "signed_out",
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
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

import SocialPage from "@/app/social/page";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  Object.assign(viewer, { signedIn: false, signedOut: true, handle: null, server: "signed_out" });
  reads.rivalry.mockClear();
  reads.heritage.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function renderPage(): Promise<string> {
  const element = await SocialPage({ searchParams: Promise.resolve({ tab: "discover" }) });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  await act(async () => { await vi.dynamicImportSettled(); });
  const html = container.innerHTML;
  await act(async () => root.unmount());
  container.remove();
  return html;
}

describe("public discovery access", () => {
  it.each(["0", "1"])("renders discovery for every account state with launch flag %s", async (flag) => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", flag);
    for (const account of [
      { signedIn: false, signedOut: true, handle: null, server: "signed_out" },
      { signedIn: true, signedOut: false, handle: null, server: "needs_handle" },
      { signedIn: true, signedOut: false, handle: "pintfan", server: "ready" },
    ]) {
      Object.assign(viewer, account);
      const html = await renderPage();
      expect(html).toContain("Pubs and pints");
      expect(html).toContain("Browse");
      expect(html).toContain("socialDiscoverBody");
      expect(html).not.toContain("Your mates, their pints");
      expect(html).not.toContain("Create your handle");
    }
    expect(reads.rivalry).toHaveBeenCalledTimes(3);
    expect(reads.heritage).toHaveBeenCalledTimes(3);
  });
});

// The session tokens of a returning sign-in are in the fragment. A redirect on
// the return keys drops them, and the person stays signed out.
describe("a sign-in that returns to Social", () => {
  const post = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const back = { _authCallback: "1", _authAttempt: "0".repeat(32) };
  const open = (query: Record<string, string | undefined>) => SocialPage({ searchParams: Promise.resolve(query) });

  beforeEach(() => vi.mocked(redirect).mockClear());

  it.each([
    ["/social", {}],
    ["/social?feed=discover", { feed: "discover" }],
    [`/social?post=${post}`, { post }],
    [`/social?post=${post}&view=gallery`, { post, view: "gallery" }],
  ])("keeps its place at %s, with a session and with an error", async (returnTo, query) => {
    for (const answer of [back, { ...back, _referralSignupProof: "proof" }, { ...back, authError: "1" }]) {
      expect((await open({ ...query, ...answer })).props.returnTo).toBe(returnTo);
    }
    expect(redirect).not.toHaveBeenCalled();
  });

  it("still sends a key that no sign-in brought to /social", async () => {
    for (const query of [{ code: "abc" }, { _authAttempt: back._authAttempt }, { ...back, other: "1" }]) {
      vi.mocked(redirect).mockClear();
      await open(query);
      expect(redirect).toHaveBeenCalledWith("/social");
    }
  });
});

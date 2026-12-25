// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SocialAccountState } from "@/lib/socialAccountState";

const viewer = vi.hoisted(() => ({
  signedIn: false,
  signedOut: false,
  identityResolved: false,
  identityUnavailable: false,
  handle: null as string | null,
  userId: "account-a",
}));
const persist = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authResumePersistence", () => ({ browserResumePersistence: { persist } }));

vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    signedIn: viewer.signedIn,
    signedOut: viewer.signedOut,
    unresolved: !viewer.signedIn && !viewer.signedOut,
  }),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    session: viewer.signedIn ? { user: { id: viewer.userId } } : null,
    handle: viewer.handle,
    identityResolved: viewer.identityResolved,
    identityUnavailable: viewer.identityUnavailable,
    retryIdentity: () => undefined,
  }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));

import SocialAccountGate from "@/components/social/SocialAccountGate";

function firstPaint(server?: SocialAccountState): string {
  const page = server === undefined || server === "ready"
    ? createElement("p", null, "Tonight listings")
    : undefined;
  return renderToStaticMarkup(
    createElement(SocialAccountGate, { surface: "tonight", returnTo: "/tonight", server }, page),
  );
}

beforeEach(() => {
  Object.assign(viewer, {
    signedIn: false,
    signedOut: false,
    identityResolved: false,
    identityUnavailable: false,
    handle: null,
    userId: "account-a",
  });
});

describe("the account gate's first paint", () => {
  it("closes a page held from before a sign-out", () => {
    viewer.signedOut = true;
    const html = firstPaint("ready");

    expect(html).toContain("Sign in to use Vibes");
    expect(html).not.toContain("Tonight listings");
  });

  it("keeps a suspended account out, though the browser holds its handle", () => {
    Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
    const html = firstPaint("suspended");

    expect(html).toContain("This account is suspended.");
    expect(html).not.toContain("Tonight listings");
    expect(html).toContain('href="/map"');
  });

  it.each(["ready", "signed_out", "needs_handle", "unavailable", undefined] as const)(
    "fails closed when identity is unavailable with server state %s",
    (server) => {
      Object.assign(viewer, { signedIn: true, identityUnavailable: true });
      const html = firstPaint(server);

      expect(html).toContain("We couldn&#x27;t check your account.");
      expect(html).not.toContain("Tonight listings");
      expect(html).toContain("Retry");
    },
  );
});

it("rechecks a suspended answer after the person switches to another account", async () => {
  Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
  persist.mockClear().mockResolvedValue(false);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const gate = () => createElement(SocialAccountGate, { returnTo: "/social", server: "suspended" });
  await act(async () => root.render(gate()));
  expect(host.textContent).toContain("This account is suspended.");
  expect(persist).not.toHaveBeenCalled();

  Object.assign(viewer, { userId: "account-b", handle: "bob" });
  await act(async () => root.render(gate()));
  expect(host.textContent).not.toContain("This account is suspended.");
  expect(persist).toHaveBeenCalledWith({ user: { id: "account-b" } }, expect.anything());
  await act(async () => root.unmount());
  host.remove();
});

it("bounds recovery when session storage cannot be used", async () => {
  Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
  persist.mockResolvedValue(true);
  const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  window.history.replaceState(null, "");
  try {
    await act(async () => {
      root.render(createElement(SocialAccountGate, { returnTo: "/today", server: "signed_out" }));
    });
    expect(host.textContent).toContain("Checking your account");
    expect(window.history.state["pubmax:account-gate-reloaded-at"]).toEqual(expect.any(Number));
    await act(async () => root.unmount());
    const second = createRoot(host);
    await act(async () => {
      second.render(createElement(SocialAccountGate, { returnTo: "/today", server: "signed_out" }));
    });
    expect(host.textContent).toContain("We couldn't check your account.");
    await act(async () => second.unmount());
  } finally {
    getItem.mockRestore();
    window.history.replaceState(null, "");
    host.remove();
  }
});

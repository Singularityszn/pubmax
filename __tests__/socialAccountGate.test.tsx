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
  it("paints the verified page before the browser answers", () => {
    const html = firstPaint("ready");

    expect(html).toContain("Tonight listings");
    expect(html).not.toContain("Checking your account");
  });

  it("paints the server's sign-in gate before the browser answers", () => {
    const html = firstPaint("signed_out");

    expect(html).toContain("Sign in to use Vibes");
    expect(html).toContain('href="/login?mode=signin&amp;from=%2Ftonight"');
  });

  it("returns a signed-out visitor to the daytime Vibes page after sign-in", () => {
    const html = renderToStaticMarkup(
      createElement(SocialAccountGate, { surface: "today", returnTo: "/today", server: "signed_out" }),
    );

    expect(html).toContain("Sign in to use Today");
    expect(html).toContain('href="/login?mode=signin&amp;from=%2Ftoday"');
  });

  it("paints the server's handle gate before the browser answers", () => {
    expect(firstPaint("needs_handle")).toContain("Create your handle");
  });

  it("waits for the browser when the server gave no answer", () => {
    expect(firstPaint()).toContain("Checking your account");
  });

  it("closes a page held from before a sign-out", () => {
    viewer.signedOut = true;
    const html = firstPaint("ready");

    expect(html).toContain("Sign in to use Vibes");
    expect(html).not.toContain("Tonight listings");
  });

  it("asks a signed-in account the server could not see to wait, not to sign in", () => {
    viewer.signedIn = true;
    const html = firstPaint("signed_out");

    expect(html).toContain("Checking your account");
    expect(html).not.toContain("Sign in to use Vibes");
  });

  it("asks an account without a handle to create one, even on a page the server sent", () => {
    viewer.signedIn = true;
    viewer.identityResolved = true;
    expect(firstPaint("ready")).toContain("Create your handle");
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

it("shows an error without reloading when session persistence fails", async () => {
  Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
  persist.mockResolvedValue(false);
  sessionStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(SocialAccountGate, { returnTo: "/social", server: "signed_out" }));
  });
  expect(host.textContent).toContain("We couldn't check your account.");
  expect(sessionStorage.getItem("pubmax:account-gate-reloaded-at")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it.each(["signed_out", "needs_handle"] as const)("lets a signed-in browser use a data-free shell when the server says %s", async (server) => {
  Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
  persist.mockClear().mockResolvedValue(false);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(SocialAccountGate, { returnTo: "/social", server, clientShell: true }, "Feed shell"));
  });
  expect(host.textContent).toContain("Feed shell");
  expect(persist).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
});

it("keeps a data-free shell hidden from a signed-out browser", () => {
  viewer.signedOut = true;
  const html = renderToStaticMarkup(createElement(SocialAccountGate, { returnTo: "/social", server: "signed_out", clientShell: true }, "Feed shell"));
  expect(html).toContain("Sign in");
  expect(html).not.toContain("Feed shell");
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

it("clears the recovery guard when the server sends the page", async () => {
  sessionStorage.setItem("pubmax:account-gate-reloaded-at", String(Date.now()));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(SocialAccountGate, { returnTo: "/today", server: "ready" }, "Vibes"));
  });
  expect(host.textContent).toContain("Vibes");
  expect(sessionStorage.getItem("pubmax:account-gate-reloaded-at")).toBeNull();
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

it("loads the page again once when the server could not read a confirmed account", async () => {
  Object.assign(viewer, { signedIn: true, identityResolved: true, handle: "alice" });
  persist.mockClear();
  sessionStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const gate = () => createElement(SocialAccountGate, { returnTo: "/social", server: "unavailable" });
  const first = createRoot(host);
  await act(async () => first.render(gate()));
  expect(host.textContent).toContain("Checking your account");
  expect(sessionStorage.getItem("pubmax:account-gate-reloaded-at")).toEqual(expect.any(String));
  expect(persist).not.toHaveBeenCalled();
  await act(async () => first.unmount());
  const second = createRoot(host);
  await act(async () => second.render(gate()));
  expect(host.textContent).toContain("We couldn't check your account.");
  await act(async () => second.unmount());
  host.remove();
});

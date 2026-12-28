// @vitest-environment jsdom
import { BroadcastChannel } from "node:worker_threads";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import HostedNights from "@/app/tonight/HostedNights";
import { beginAuthAttempt, captureAuthCallback } from "@/lib/authRedirect";
import { noteLinkSignIn } from "@/lib/guestPlanProof";
import { memoryStorage } from "./helpers/memoryStorage";

const viewer = vi.hoisted(() => ({ user: null as null | { id: string }, router: {} }));
vi.mock("next/navigation", () => ({ useRouter: () => viewer.router }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => viewer }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: !!viewer.user, signedOut: !viewer.user }),
}));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: (...args: Parameters<typeof fetch>) => fetch(...args) }));
vi.mock("next/link", () => ({ default: ({ children, href, onClick }: {
  children: React.ReactNode; href: string; onClick?: () => void;
}) => <a href={href} onClick={e => { e.preventDefault(); onClick?.(); }}>{children}</a> }));

afterEach(() => {
  viewer.user = null;
  history.replaceState(null, "", "/");
  window.dispatchEvent(new Event("pagehide"));
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["private date", "registration", "same tab", "different account", "different date", "expired request"] as const)(
"resumes only the invitation requested by the account that opened its email link (%s)", async scenario => {
  vi.stubGlobal("BroadcastChannel", BroadcastChannel);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const embedded = scenario === "registration";
  const requested = Promise.withResolvers<string>();
  vi.stubGlobal("fetch", vi.fn((_, init) => {
    requested.resolve(JSON.parse(init.body)[embedded ? "key" : "invitation"]);
    return new Promise(() => {});
  }));
  const id = crypto.randomUUID();
  const invitation = crypto.randomUUID();
  const path = "/tonight?gather=" + id + (embedded ? "&registration=1" : "");
  history.replaceState(null, "", path + (embedded ? "#registration=" : "#invitation=") + invitation);
  const tabA = sessionStorage;
  const tabB = scenario === "same tab" ? tabA : memoryStorage();
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () => act(() => root.render(<HostedNights id={id} embedded={embedded} account />));
  try {
    await render();
    const signIn = container.querySelector<HTMLAnchorElement>('a[href^="/login"]')!;
    const login = new URL(signIn.href);
    act(() => signIn.click());
    expect(login.href).not.toContain(invitation);
    const back = login.searchParams.get("from")!;
    const start = beginAuthAttempt(login.href, back, { persistentStorage: localStorage, tabStorage: tabA, cryptoProvider: crypto });
    if (!start.ok) throw new Error(start.message);
    expect(start.callbackUrl).not.toContain(invitation);
    expect(JSON.stringify(localStorage)).not.toContain(invitation);
    const dest = new URL(back, login.origin);
    if (scenario === "different date") dest.searchParams.set("gather", crypto.randomUUID());
    dest.searchParams.set("_authCallback", "1");
    dest.searchParams.set("_authAttempt", start.id);
    dest.hash = "#access_token=header.payload.signature&refresh_token=refresh-token-1&token_type=bearer";
    const result = await captureAuthCallback(dest.href, { persistentStorage: localStorage, tabStorage: tabB,
      lockManager: { request: (_: string, run: () => void) => run() } as unknown as LockManager });
    expect(result?.localAttemptOwned).toBe(true);
    result?.releaseCoordination();
    viewer.user = { id: "guest" };
    noteLinkSignIn(localStorage, start.id, "header." + btoa(JSON.stringify({ sub: viewer.user.id })) + ".signature");
    if (scenario === "different account") viewer.user = { id: "other" };
    if (scenario === "expired request") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 601_000);
    history.replaceState(null, "", result!.cleanUrl);
    vi.stubGlobal("sessionStorage", tabB);
    expect(location.hash).toBe("");
    await render();
    const resume = ["private date", "registration", "same tab"].includes(scenario);
    expect(await requested.promise).toBe(resume ? invitation : "");
    expect(JSON.stringify(localStorage)).not.toContain(invitation);
  } finally {
    act(() => root.unmount());
    tabA.clear();
  }
});

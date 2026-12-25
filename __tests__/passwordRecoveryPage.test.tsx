// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ configured: true }) }));
vi.mock("@/lib/authClient", () => ({ captureRecoverySessionBaseline: vi.fn(() => ({ value: null, matches: () => true })), installRecoveredSession: vi.fn(), preloadPasswordRecoveryAuth: vi.fn() }));
vi.mock("@/lib/passwordRecoveryClient", () => ({ createPasswordRecoveryFinisher: vi.fn() }));

import PasswordRecoveryPage from "@/components/auth/PasswordRecoveryPage";
import { addressHash, AUTH_ATTEMPT_TTL_MS, LINK_SIGN_IN_KEY, linkSignedIn, tabAskedFor } from "@/lib/guestPlanProof";

let host: HTMLDivElement;
let root: Root;
const token = "a".repeat(56);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("scrubs the proof without losing the form when the initial hash-change event arrives", () => {
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(StrictMode, null, createElement(PasswordRecoveryPage, { reset: true }))));
  expect(window.location.hash).toBe("");
  act(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  expect(host.querySelector("#recovery-password")).not.toBeNull();
  expect(host.querySelector("[role=alert]")).toBeNull();
});

function fillPassword(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(id)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it.each([["the account this tab asked for", "Guest@example.test", "installed", true], ["another account", "other@example.test", "installed", false], ["a sign-in that failed", "guest@example.test", "retry", false]] as const)(
  "proves the reset to the tab that asked for it only for %s", async (_, asked, outcome, proved) => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    act(() => root.render(createElement(PasswordRecoveryPage)));
    act(() => fillPassword("#recovery-email", asked));
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(host.querySelector("h1")?.textContent).toBe("Check your inbox"));
    const address = (await addressHash(asked))!;
    const link = { id: address, address, expiresAt: Date.now() + AUTH_ATTEMPT_TTL_MS };
    expect(tabAskedFor(window.sessionStorage, link)).toBe(true);

    const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
    const { installRecoveredSession } = await import("@/lib/authClient");
    const session = { access_token: `h.${btoa(JSON.stringify({ sub: "owner" }))}.s`, refresh_token: "r", user: { id: "owner", email: "guest@example.test" } };
    vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(vi.fn().mockResolvedValue({ status: "saved", session }), { dispose: vi.fn() }));
    let duringInstall: string | null = null;
    vi.mocked(installRecoveredSession).mockImplementation(async () => { duringInstall = window.localStorage.getItem(LINK_SIGN_IN_KEY); return outcome; });
    window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
    act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(duringInstall).not.toBeNull());
    await vi.waitFor(() => expect(host.querySelector("h1")?.textContent).toBe(outcome === "installed" ? "Password saved" : "Finish signing in"));
    expect(linkSignedIn(window.localStorage, null, link, "owner") === true).toBe(proved);
  },
);

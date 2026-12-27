// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ configured: true }) }));
vi.mock("@/lib/authClient", () => ({ captureRecoverySessionBaseline: vi.fn(() => ({ value: null, matches: () => true })), installRecoveredSession: vi.fn(), preloadPasswordRecoveryAuth: vi.fn() }));
vi.mock("@/lib/passwordRecoveryClient", () => ({ createPasswordRecoveryFinisher: vi.fn() }));

import PasswordRecoveryPage from "@/components/auth/PasswordRecoveryPage";
import { addressHash, AUTH_ATTEMPT_TTL_MS, LINK_SIGN_IN_KEY, linkSignedIn, tabAskedFor } from "@/lib/guestPlanProof";
import { noteResetAsked } from "@/lib/passwordResetProof";

let host: HTMLDivElement;
let root: Root;
const token = "a".repeat(56);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("has no native password form before the recovery proof is captured", () => {
  host.innerHTML = renderToString(createElement(PasswordRecoveryPage, { reset: true }));
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector("input")).toBeNull();
});

it("scrubs the proof without losing the form when the initial hash-change event arrives", () => {
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(StrictMode, null, createElement(PasswordRecoveryPage, { reset: true }))));
  expect(window.location.hash).toBe("");
  act(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  expect(host.querySelector("#recovery-password")).not.toBeNull();
  expect(host.querySelector("[role=alert]")).toBeNull();
});

it("opens a replacement email link in the same tab after a missing-link error", () => {
  window.history.replaceState(null, "", "/auth/reset-password");
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  expect(host.querySelector("#recovery-password")).toBeNull();
  act(() => {
    window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(host.querySelector("#recovery-password")).not.toBeNull();
  expect(window.location.hash).toBe("");
});

it("disables request submission in server HTML until the client takes ownership", () => {
  host.innerHTML = renderToString(createElement(PasswordRecoveryPage));
  expect(host.querySelector("button[type=submit]")?.hasAttribute("disabled")).toBe(true);
  expect(host.querySelector("#recovery-email")?.hasAttribute("disabled")).toBe(true);
});

function fillPassword(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(id)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("marks only confirmation invalid when passwords differ", () => {
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "Different123!"); });
  act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const confirm = host.querySelector("#recovery-confirm")!;
  expect(confirm.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(confirm);
  expect(host.querySelector("#recovery-password")!.getAttribute("aria-invalid")).toBe("false");
  expect(document.getElementById(confirm.getAttribute("aria-describedby")!)).not.toBeNull();
});

it.each(["unmount", "replacement"])("cancels private verification on page %s before any password mutation", async mode => {
  const actual = await vi.importActual<typeof import("@/lib/passwordRecoveryClient")>("@/lib/passwordRecoveryClient");
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  let release!: (value: unknown) => void;
  let began!: () => void;
  let ended!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const settled = new Promise<void>(resolve => { ended = resolve; });
  const auth = {
    verifyOtp: vi.fn(() => { began(); return new Promise<never>(resolve => { release = resolve as (value: unknown) => void; }); }),
    updateUser: vi.fn(), signOut: vi.fn(), getSession: vi.fn(),
  };
  const finish = actual.passwordRecoveryFinisher(auth, token);
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(async (...args: Parameters<typeof finish>) => {
    const result = await finish(...args); ended(); return result;
  }, { dispose: vi.fn() }));
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await started;
  });
  act(() => {
    if (mode === "unmount") root.unmount();
    else {
      window.history.replaceState(null, "", `/auth/reset-password#token_hash=${"b".repeat(56)}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  });
  await act(async () => {
    release({ data: { session: { access_token: "private", refresh_token: "private", user: { id: "owner" } }, user: { id: "owner" } }, error: null });
    await settled;
  });
  expect(auth.updateUser).not.toHaveBeenCalled();
  expect(auth.signOut).not.toHaveBeenCalled();
});

it("offers only session completion after a saved password needs cleanup retry", async () => {
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  const { installRecoveredSession } = await import("@/lib/authClient");
  const finish = vi.fn()
    .mockResolvedValueOnce({ status: "retry", passwordSaved: true, message: "Your password is saved. Try again to secure your account." })
    .mockResolvedValueOnce({ status: "saved", session: { access_token: "saved", refresh_token: "saved", user: { id: "owner" } } });
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(finish, { dispose: vi.fn() }));
  vi.mocked(installRecoveredSession).mockResolvedValue("installed");
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("input")).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Finish signing in");
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(host.querySelector("[role=status]")).not.toBeNull();
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Password saved");
});

it("opts revealed passwords out of spelling, correction and capitalisation services", () => {
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => host.querySelector<HTMLButtonElement>(".passwordRecoveryLabel button")!.click());
  for (const input of host.querySelectorAll<HTMLInputElement>("input")) {
    expect(input.type).toBe("text");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("none");
  }
});

it("keeps request entry focusable during submission and restores it after failure for retry", async () => {
  let release!: (response: Response) => void;
  const request = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
  vi.stubGlobal("fetch", request);
  act(() => root.render(createElement(PasswordRecoveryPage)));
  act(() => fillPassword("#recovery-email", "private@example.test"));
  const input = host.querySelector<HTMLInputElement>("#recovery-email")!;
  input.focus();
  act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(input.disabled).toBe(false);
  expect(input.readOnly).toBe(true);
  const failure = new Response("unavailable", { status: 503 });
  await act(async () => { release(failure); });
  expect(failure.bodyUsed).toBe(true);
  expect(await failure.body!.getReader().read()).toEqual({ done: true, value: undefined });
  expect(document.activeElement).toBe(input);
  expect(input.readOnly).toBe(false);
  act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const success = Response.json({ message: "neutral" });
  await act(async () => { release(success); });
  expect(success.bodyUsed).toBe(true);
  expect(await success.body!.getReader().read()).toEqual({ done: true, value: undefined });
  await vi.waitFor(() => expect(host.querySelector("form")).toBeNull());
  expect(request).toHaveBeenCalledTimes(2);
});

it("replaces an impossible cleanup retry with the existing sign-in path", async () => {
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(vi.fn().mockResolvedValue({ status: "sign-in" }), { dispose: vi.fn() }));
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector(".passwordRecoveryBody a")?.getAttribute("href")).toBe("/login");
});

it("offers existing sign-in after a saved password cannot be persisted in this browser", async () => {
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  const { installRecoveredSession } = await import("@/lib/authClient");
  const dispose = vi.fn();
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(vi.fn().mockResolvedValue({ status: "saved", session: { access_token: "saved", refresh_token: "saved", user: { id: "owner" } } }), { dispose }));
  vi.mocked(installRecoveredSession).mockResolvedValueOnce("unavailable");
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector(".passwordRecoveryBody a")?.getAttribute("href")).toBe("/login");
  expect(dispose).toHaveBeenCalledTimes(1);
});

it("disposes the private recovery client when the submitted proof is invalid", async () => {
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  const dispose = vi.fn();
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(vi.fn().mockResolvedValue({ status: "invalid" }), { dispose }));
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("input")).toBeNull();
  expect(dispose).toHaveBeenCalledTimes(1);
});

it("offers sign-in if storage becomes unreadable after a saved-password retry", async () => {
  const { createPasswordRecoveryFinisher } = await import("@/lib/passwordRecoveryClient");
  const { captureRecoverySessionBaseline } = await import("@/lib/authClient");
  const finish = vi.fn().mockResolvedValue({ status: "retry", passwordSaved: true, message: "Retry" });
  vi.mocked(createPasswordRecoveryFinisher).mockResolvedValue(Object.assign(finish, { dispose: vi.fn() }));
  vi.mocked(captureRecoverySessionBaseline).mockReturnValueOnce({ value: null, matches: () => true }).mockReturnValueOnce(null);
  window.history.replaceState(null, "", `/auth/reset-password#token_hash=${token}`);
  act(() => root.render(createElement(PasswordRecoveryPage, { reset: true })));
  act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector(".passwordRecoveryBody a")?.getAttribute("href")).toBe("/login");
  expect(finish).toHaveBeenCalledTimes(1);
});

it.each([["the account this tab asked for", "Guest@example.test", "installed", true], ["another account", "other@example.test", "installed", false], ["a sign-in that failed", "guest@example.test", "retry", false], ["a request made after its page opened", "guest@example.test", "installed", false]] as const)(
  "proves the reset to the tab that asked for it only for %s", async (which, asked, outcome, proved) => {
    const late = which === "a request made after its page opened";
    vi.useFakeTimers({ toFake: ["Date"] });
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    if (!late) {
      act(() => root.render(createElement(PasswordRecoveryPage)));
      act(() => fillPassword("#recovery-email", asked));
      await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await vi.waitFor(() => expect(host.querySelector("h1")?.textContent).toBe("Check your inbox"));
    }
    const address = (await addressHash(asked))!;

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
    if (late) {
      vi.setSystemTime(Date.now() + 1);
      await noteResetAsked(window.localStorage, window.sessionStorage, asked);
    }
    const link = { id: address, address, expiresAt: Date.now() + AUTH_ATTEMPT_TTL_MS };
    expect(tabAskedFor(window.sessionStorage, link)).toBe(true);
    act(() => { fillPassword("#recovery-password", "London123!"); fillPassword("#recovery-confirm", "London123!"); });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(duringInstall).not.toBeNull());
    await vi.waitFor(() => expect(host.querySelector("h1")?.textContent).toBe(outcome === "installed" ? "Password saved" : "Finish signing in"));
    expect(linkSignedIn(window.localStorage, null, link, "owner") === true).toBe(proved);
  },
);

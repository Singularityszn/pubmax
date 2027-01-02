// @vitest-environment jsdom

// The handle and password sign-in form. A browser and a password manager must
// recognise it as a login form, it may never offer to set a password, and its
// way out is said on every failure, so the words never tell anybody whether a
// handle exists.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HANDLE_PASSWORD_GENERIC_ERROR } from "@/lib/passwordPolicy";

const setSession = vi.hoisted(() => vi.fn());

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ configured: true }) }));
vi.mock("@/lib/authClient", () => ({ ensureSupabaseBrowser: async () => ({ auth: { setSession } }) }));
vi.mock("@/lib/authSessionResumeClient", () => ({ persistSessionForResume: async () => {} }));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => {} }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import MagicLinkForm from "@/components/auth/MagicLinkForm";
import HandlePasswordSignIn from "@/components/auth/HandlePasswordSignIn";

const NO_PASSWORD_GUIDANCE =
  "No password yet? Sign in with your email link and create one from your profile.";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

beforeEach(() => {
  setSession.mockReset().mockResolvedValue({ error: null });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const field = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`);

async function openForm() {
  await act(async () => root.render(createElement(HandlePasswordSignIn)));
  const toggle = host.querySelector<HTMLButtonElement>("button");
  await act(async () => toggle?.click());
}

async function type(name: string, value: string) {
  const input = field(name);
  if (!input) throw new Error(`no ${name} field`);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function signIn(handle: string, password: string) {
  await type("username", handle);
  await type("password", password);
  const form = host.querySelector("form");
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("the handle and password sign-in form", () => {
  it("uses password manager values even when no input event fired", async () => {
    fetchMock.mockResolvedValue(json(401, { error: HANDLE_PASSWORD_GENERIC_ERROR }));
    await openForm();
    field("username")!.value = "visitor";
    field("password")!.value = "A valid test password";
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      handle: "visitor", password: "A valid test password",
    });
  });

  it("sends the address filled by the browser and clears it on cancel", async () => {
    const send = vi.fn().mockResolvedValue({ status: "sent", message: "Link sent" });
    await act(async () => root.render(<MagicLinkForm disabled={false} hasSocialProviders={false}
      signInWithEmail={send} cancelAuthAttempt={vi.fn()} />));
    const email = host.querySelector<HTMLInputElement>("input[type=email]")!;
    email.value = "visitor@example.test";
    await act(async () => email.form!.requestSubmit());
    expect(send).toHaveBeenCalledWith("visitor@example.test");
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="button"]')!.click());
    expect(email.value).toBe("");
  });

  it("posts the handle and password to its own route without leaving the page", async () => {
    fetchMock.mockResolvedValue(json(401, { error: HANDLE_PASSWORD_GENERIC_ERROR }));
    await openForm();
    await signIn("karan", "Pubmaxx1!");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [path, init] = fetchMock.mock.calls[0] ?? [];
    expect(path).toBe("/api/auth/handle-password");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      handle: "karan",
      password: "Pubmaxx1!",
    });
  });

  it("says the same way out after every failure, whoever the handle is", async () => {
    for (const response of [
      json(401, { error: HANDLE_PASSWORD_GENERIC_ERROR }),
      json(429, { error: "Too many attempts. Try again in a few minutes." }),
      json(500, {}),
    ]) {
      fetchMock.mockResolvedValueOnce(response);
      await openForm();
      await signIn("karan", "Pubmaxx1!");

      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      expect(host.textContent).toContain(NO_PASSWORD_GUIDANCE);
      act(() => root.unmount());
      root = createRoot(host);
    }
  });
});

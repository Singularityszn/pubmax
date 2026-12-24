// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "@/lib/analytics";
import LoginPage from "@/components/auth/LoginPage";
import MagicLinkForm from "@/components/auth/MagicLinkForm";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: { id: "member-a", email: "member@example.test", user_metadata: {} } as Record<string, unknown> | null,
  unavailable: false,
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: {
  href: string; children: React.ReactNode;
}) => createElement("a", { href, ...props }, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({
  user: auth.user, loading: false, configured: true,
  supabaseAuthState: auth.unavailable ? "unavailable" : auth.user ? "authenticated" : "signed-out",
  clerkIntegrationConfigured: false, socialProviders: { google: false, apple: false, microsoft: false },
  socialProvidersResolved: true, handle: null, welcomeBack: null,
  cancelAuthAttempt: vi.fn(), signOut: vi.fn(), switchAccount: vi.fn(), resumeSignIn: vi.fn(),
  signInWithEmail: vi.fn(), signInWithGoogle: vi.fn(), signInWithApple: vi.fn(),
}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  auth.user = { id: "member-a", email: "member@example.test", user_metadata: {} };
  auth.unavailable = false;
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("unavailable sign-in with a known account", () => {
  it.each([false, true])("keeps the map and profile doors after auth becomes unavailable, add account: %s", async (addAccount) => {
    await act(async () => root.render(<LoginPage addAccount={addAccount} />));
    if (addAccount) expect(host.querySelector('section[aria-label="Sign-in options"]')).not.toBeNull();
    auth.unavailable = true;
    await act(async () => root.render(<LoginPage addAccount={addAccount} />));
    const links = [...host.querySelectorAll("a")];
    expect(links.find((link) => link.textContent?.trim() === (addAccount ? "Continue to the map" : "Explore the map"))?.getAttribute("href")).toBe("/map");
    expect(links.find((link) => link.textContent === "Your profile")?.getAttribute("href")).toBe("/u/you");
    if (addAccount) {
      expect(host.textContent).not.toContain("Browse without signing in");
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("still signed in");
      expect(host.querySelector('section[aria-label="Sign-in options"]')).toBeNull();
    }
  });

  it("keeps recovery and anonymous browsing when no account is known", async () => {
    auth.user = null;
    auth.unavailable = true;
    await act(async () => root.render(<LoginPage addAccount />));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Your account could not be checked.");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(true);
    expect([...host.querySelectorAll("a")].find((link) => link.textContent?.includes("Browse without signing in"))?.getAttribute("href")).toBe("/map");
    expect(host.textContent).not.toContain("Your profile");
  });
});

it("lets an empty email submission explain the missing address without sending", async () => {
  const send = vi.fn();
  await act(async () => root.render(<MagicLinkForm disabled={false} hasSocialProviders={false} signInWithEmail={send} cancelAuthAttempt={() => {}} />));
  const button = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(button.disabled).toBe(false);
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(host.querySelector('input[aria-invalid="true"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["/plan?build=1&via=pub&add=venue-dmtau6&addCity=london", 1],
  ["/plan?shortlist=1", 1],
  ["/plan?resumePlanAction=2129159c-0433-4a20-af0f-35a491852350", 1],
  ["/plan?resumePlanAction=invalid", 0],
  ["/plan?shortlist=1&comparison=a%2Cb", 0],
  ["/planner", 0],
  ["//other.example/plan", 0],
] as const)("measures the Plan login form for %s only once when visible", async (from, count) => {
  auth.user = null;
  vi.mocked(trackEvent).mockClear();
  for (let render = 0; render < 2; render++) {
    await act(async () => root.render(<LoginPage from={from} />));
  }
  expect(host.querySelector('section[aria-label="Sign-in options"]')).not.toBeNull();
  expect(vi.mocked(trackEvent).mock.calls.filter(([name]) => name === "plan_sign_in_shown")).toHaveLength(count);
});

// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SignInButton from "@/components/auth/SignInButton";

// A signed-in person whose account part did not arrive must keep a way to
// their account and to Sign out, and must never be offered "Sign in".

const authState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const chunk = vi.hoisted(() => ({ fail: true }));

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => authState.current }));
vi.mock("@/components/auth/ClerkAccountControls", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/social" }));
vi.mock("@/components/auth/SignedInAccountControl", async (importOriginal) => {
  if (chunk.fail) throw new Error("Failed to load chunk");
  return importOriginal();
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  authState.current = {
    loading: false,
    configured: true,
    supabaseAuthState: "authenticated",
    clerkIntegrationConfigured: false,
    socialProviders: { google: true, apple: false, microsoft: false },
    signInWithGoogle: async () => ({}),
    signInWithApple: async () => ({}),
    signInWithMicrosoft: async () => ({}),
    signInWithEmail: async () => ({}),
    cancelAuthAttempt: () => {},
    switchAccount: async () => ({}),
    signOut: async () => {},
    user: { id: "user-1", email: "mia@example.com", user_metadata: {} },
    handle: "mia",
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("the signed-in account control when its part fails to load", () => {
  it("keeps an Account control in the slot, never Sign in, and recovers on tap", async () => {
    await act(async () => {
      root.render(createElement(SignInButton, { compact: true }));
    });
    const retry = container.querySelector<HTMLButtonElement>("button.authCompactTrigger");
    expect(retry?.getAttribute("aria-label")).toBe("Account options did not load. Try again");
    expect(container.querySelector(".authUserNav[data-auth-configured='true']")).not.toBeNull();
    expect(container.textContent).not.toContain("Sign in");

    chunk.fail = false;
    await act(async () => {
      retry!.click();
      await import("@/components/auth/SignedInAccountControl");
    });
    const trigger = container.querySelector<HTMLButtonElement>("button.authCompactTrigger");
    expect(trigger?.getAttribute("aria-label")).toBe("Account options for @mia");
    await act(async () => trigger!.click());
    const signOut = [...container.querySelectorAll<HTMLButtonElement>(".authMenu button")].find(
      (candidate) => candidate.textContent?.trim() === "Sign out",
    );
    expect(signOut).toBeDefined();
  });
});

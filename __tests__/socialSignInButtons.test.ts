import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import SignInButton from "@/components/auth/SignInButton";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";

const authState = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => authState.current,
}));

afterEach(() => {
  authState.current = {};
});

const noop = async () => {};

function renderProviders(
  availability: { google: boolean; apple: boolean; microsoft: boolean },
): string {
  return renderToStaticMarkup(
    createElement(SocialSignInButtons, {
      availability,
      disabled: false,
      onGoogle: noop,
      onApple: noop,
      onMicrosoft: noop,
    }),
  );
}

describe("social sign-in provider rendering", () => {
  it("renders no clickable provider when every live provider is disabled", () => {
    const html = renderProviders({ google: false, apple: false, microsoft: false });

    expect(html).toBe("");
  });

  it("renders Google only when live settings enable Google", () => {
    const html = renderProviders({ google: true, apple: false, microsoft: false });

    expect(html).toContain('aria-label="Continue with Google"');
    expect(html).not.toContain("Continue with Apple");
  });

  it("renders Apple only when live settings enable Apple", () => {
    const html = renderProviders({ google: false, apple: true, microsoft: false });

    expect(html).toContain('aria-label="Continue with Apple"');
    expect(html).not.toContain("Continue with Google");
  });

  it("renders Microsoft only when live settings enable Microsoft", () => {
    const html = renderProviders({ google: false, apple: false, microsoft: true });

    expect(html).toContain('aria-label="Continue with Microsoft"');
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain("Continue with Apple");
  });
});

describe("signed-out sign-in surface", () => {

  it("renders no sign-in door when sign-in is not configured", () => {
    authState.current = {
      user: null,
      loading: false,
      configured: false,
      socialProviders: { google: true, apple: false, microsoft: false },
      signInWithGoogle: vi.fn(),
      signInWithApple: vi.fn(),
      signInWithMicrosoft: vi.fn(),
      signInWithEmail: vi.fn(),
      cancelAuthAttempt: vi.fn(),
      signOut: vi.fn(),
    };

    const html = renderToStaticMarkup(createElement(SignInButton));

    expect(html).toBe(
      '<span hidden="" data-auth-configured="false" data-auth-resolved="false" data-auth-empty="true"></span>',
    );
    expect(html).not.toContain('aria-label="Continue with Google"');
    expect(html).not.toContain("Continue with Apple");
    expect(html).not.toContain("Continue with email");
  });
});

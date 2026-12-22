import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import MagicLinkForm from "@/components/auth/MagicLinkForm";
import SignInButton from "@/components/auth/SignInButton";
import SignedInAccountControl from "@/components/auth/SignedInAccountControl";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";

const authState = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => authState.current,
}));
// Clerk controls are portalled in by the Clerk tree (ConfiguredClerkTree); the
// gate SignInButton owns is whether it renders their ClerkAccountSlot host.

afterEach(() => {
  authState.current = {};
  vi.unstubAllEnvs();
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

describe("email sign-in heading", () => {
  function renderEmail(hasSocialProviders: boolean): string {
    return renderToStaticMarkup(
      createElement(MagicLinkForm, {
        disabled: false,
        hasSocialProviders,
        signInWithEmail: vi.fn(),
        cancelAuthAttempt: vi.fn(),
      }),
    );
  }

  it("reads as the complete primary path when no social provider is available", () => {
    expect(renderEmail(false)).toContain("Continue with email");
    expect(renderEmail(false)).not.toContain("Or continue with email");
  });

  it("reads as the alternative path when a social provider is available", () => {
    expect(renderEmail(true)).toContain("Or continue with email");
  });
});

describe("signed-out sign-in surface", () => {
  function renderSignIn(
    socialProviders: { google: boolean; apple: boolean; microsoft: boolean },
  ): string {
    authState.current = {
      user: null,
      loading: false,
      configured: true,
      supabaseAuthState: "signed-out",
      socialProviders,
      signInWithGoogle: vi.fn(),
      signInWithApple: vi.fn(),
      signInWithMicrosoft: vi.fn(),
      signInWithEmail: vi.fn(),
      cancelAuthAttempt: vi.fn(),
      signOut: vi.fn(),
    };
    return renderToStaticMarkup(createElement(SignInButton));
  }

  it("renders complete email sign-in and no social dead ends when all are disabled", () => {
    const html = renderSignIn({ google: false, apple: false, microsoft: false });

    expect(html).toContain("Continue with email");
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("Continue with Google");
    expect(html).not.toContain("Continue with Apple");
  });

  it("adds an enabled provider without replacing email sign-in", () => {
    const html = renderSignIn({ google: true, apple: false, microsoft: false });

    expect(html).toContain('aria-label="Continue with Google"');
    expect(html).toContain("Or continue with email");
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("Continue with Apple");
  });

  it("hides Clerk login when no product Supabase session exists", () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk");
    authState.current = {
      user: null,
      loading: false,
      configured: false,
      clerkIntegrationConfigured: false,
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
    expect(html).not.toContain("clerkAccountSlot");
  });
});

// The signed-in control as SignInButton draws it with a closed, idle menu.
function signedInControl(compact = true) {
  return createElement(SignedInAccountControl, {
    compact, clientHydrated: false, menuId: "account-menu", menuOpen: false,
    onToggleMenu: () => {}, onCloseMenu: () => {},
    rootRef: createRef<HTMLDivElement>(), menuRef: createRef<HTMLDivElement>(), triggerRef: createRef<HTMLButtonElement>(),
    busy: false, error: null, onSignOut: () => {},
  });
}

describe("signed-in account surface", () => {
  it("hides Clerk controls when a publishable key exists without the server key", () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk");
    authState.current = {
      user: {
        id: "account-a",
        email: "reader@example.com",
        user_metadata: {},
      },
      loading: false,
      configured: true,
      clerkIntegrationConfigured: false,
      socialProviders: { google: false, apple: false, microsoft: false },
      signInWithGoogle: vi.fn(),
      signInWithApple: vi.fn(),
      signInWithMicrosoft: vi.fn(),
      signInWithEmail: vi.fn(),
      cancelAuthAttempt: vi.fn(),
      signOut: vi.fn(),
    };

    const html = renderToStaticMarkup(signedInControl(false));

    expect(html).toContain("reader@example.com");
    expect(html).not.toContain("clerkAccountSlot");
  });

  it("makes Clerk secondary controls reachable only after the server confirms both keys", () => {
    authState.current = {
      user: {
        id: "account-a",
        email: "reader@example.com",
        user_metadata: {},
      },
      loading: false,
      configured: true,
      clerkIntegrationConfigured: true,
      socialProviders: { google: false, apple: false, microsoft: false },
      signInWithGoogle: vi.fn(),
      signInWithApple: vi.fn(),
      signInWithMicrosoft: vi.fn(),
      signInWithEmail: vi.fn(),
      cancelAuthAttempt: vi.fn(),
      signOut: vi.fn(),
    };

    const html = renderToStaticMarkup(signedInControl(false));

    expect(html).toContain("clerkAccountSlot");
  });
});

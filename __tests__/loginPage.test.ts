import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authActions = vi.hoisted(() => ({
  google: vi.fn(async () => ({ error: null })),
  apple: vi.fn(async () => ({ error: null })),
  email: vi.fn(async () => ({ status: "sent" as const, message: "link sent" })),
  resume: vi.fn(async () => ({ status: "sent" as const, message: "link sent" })),
}));

const loginEntries = vi.hoisted(() => ({
  google: null as null | (() => void | Promise<void>),
  apple: null as null | (() => void | Promise<void>),
  email: null as null | ((email: string) => Promise<unknown>),
  passwordDestination: undefined as string | null | undefined,
}));

const authState = vi.hoisted(() => ({
  current: {
    user: null as { email?: string; user_metadata?: Record<string, unknown> } | null,
    loading: false,
    configured: true,
    supabaseAuthState: "signed-out" as "signed-out" | "unavailable",
    welcomeBack: null as { maskedEmail: string | null } | null,
  },
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => createElement("a", { href, ...rest }, children),
}));

const navigation = vi.hoisted(() => ({ redirect: vi.fn() }));

const requestHeaders = vi.hoisted((): Record<string, string> => ({}));
const requestCookies = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  headers: async () => new Headers(requestHeaders),
  cookies: async () => ({
    get: (name: string) => {
      const value = requestCookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    toString: () => [...requestCookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; "),
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  redirect: navigation.redirect,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: authState.current.user,
    loading: authState.current.loading,
    configured: authState.current.configured,
    supabaseAuthState: authState.current.supabaseAuthState,
    clerkIntegrationConfigured: false,
    socialProviders: { google: true, apple: true , microsoft: false },
    socialProvidersResolved: true,
    signInWithGoogle: authActions.google,
    signInWithApple: authActions.apple,
    signInWithEmail: authActions.email,
    cancelAuthAttempt: vi.fn(),
    signOut: vi.fn(async () => undefined),
    switchAccount: vi.fn(async () => ({ status: "switched" })),
    welcomeBack: authState.current.welcomeBack,
    resumeSignIn: authActions.resume,
    handle: null,
  }),
}));

vi.mock("@/components/auth/MagicLinkForm", () => ({
  default: ({ signInWithEmail }: { signInWithEmail: (email: string) => Promise<unknown> }) => {
    loginEntries.email = signInWithEmail;
    return createElement("form", { className: "authMagicLink" }, "email form");
  },
}));

vi.mock("@/components/auth/SocialSignInButtons", () => ({
  default: ({
    onGoogle,
    onApple,
  }: {
    onGoogle: () => void | Promise<void>;
    onApple: () => void | Promise<void>;
  }) => {
    loginEntries.google = onGoogle;
    loginEntries.apple = onApple;
    return createElement("div", { className: "authProviders" }, "social");
  },
}));

vi.mock("@/components/auth/HandlePasswordSignIn", () => ({
  default: ({ redirectTo }: { redirectTo?: string | null }) => {
    loginEntries.passwordDestination = redirectTo;
    return createElement("div", { className: "authHandlePassword" }, "password");
  },
}));

import LoginPage from "@/components/auth/LoginPage";

// The page declares every prop optional with a `= {}` default, so React's own
// inference reads it as taking none. This names the props it really accepts.
const LoginPageWithProps = LoginPage as FunctionComponent<
  NonNullable<Parameters<typeof LoginPage>[0]>
>;

beforeEach(() => {
  authActions.google.mockClear();
  authActions.apple.mockClear();
  authActions.email.mockClear();
  authActions.resume.mockClear();
  loginEntries.google = null;
  loginEntries.apple = null;
  loginEntries.email = null;
  loginEntries.passwordDestination = undefined;
  authState.current = {
    user: null,
    loading: false,
    configured: true,
    supabaseAuthState: "signed-out",
    welcomeBack: null,
  };
  navigation.redirect.mockClear();
  requestCookies.clear();
});

describe("login page", () => {
  it("offers recovery instead of sign-in actions when configured auth is unavailable", () => {
    authState.current.supabaseAuthState = "unavailable";
    const html = renderToStaticMarkup(createElement(LoginPage));
    expect(html).toContain("Sign-in is temporarily unavailable");
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Try again<\/button>/);
    expect(html).toContain("Browse without signing in");
    expect(html).not.toContain('aria-label="Sign-in options"');
    expect(html).not.toContain("email form");
    expect(html).not.toContain("By signing in you agree");
  });

  it.each([
    ["/map?sel=venue-1k9qmvp&accept=1&log=1", "/map?sel=venue-1k9qmvp"],
    ["/map/bath?sel=venue-bat-123&contribute=price", "/map/bath?sel=venue-bat-123"],
    ["/map?sel=venue-uk-n123&at=51.51,-0.12", "/map?sel=venue-uk-n123&amp;at=51.5100%2C-0.1200"],
    ["/map?sel=a&sel=b", "/map"],
    ["//example.com/map?sel=venue-123", "/map"],
    ["/login?from=/map?sel=venue-123", "/map"],
  ])("offers a browse-only way back from %s", (from, expected) => {
    const html = renderToStaticMarkup(createElement(LoginPageWithProps, { from }));
    expect(html).toContain(`href="${expected}" class="loginPageQuietLink"`);
  });

  // Back from Google, Apple or Microsoft: the session is in the fragment and
  // the cookie is not set yet, so the callback marker is the hint.
  it("holds the email door back on a provider callback landing", async () => {
    authState.current.loading = true;
    const { default: LoginRoute } = await import("@/app/login/page");
    const landing = renderToStaticMarkup(
      await LoginRoute({ searchParams: Promise.resolve({ _authCallback: "1" }) }),
    );
    expect(landing).toContain("loginPageSkeleton");
    expect(landing).not.toContain("email form");

    const failed = renderToStaticMarkup(
      await LoginRoute({
        searchParams: Promise.resolve({ _authCallback: "1", authError: "1" }),
      }),
    );
    expect(failed).not.toContain("loginPageSkeleton");
    expect(failed).toContain("email form");
  });

  it.each(["signin", "signup"] as const)("keeps Welcome back for a returning resume cookie at the %s door", (initialIntent) => {
    authState.current.welcomeBack = { maskedEmail: "k***@example.test" };
    const html = renderToStaticMarkup(createElement(LoginPageWithProps, {
      initialIntent, from: "/pubs/venue-11wwbzz?wantToVisit=01234567-89ab-4def-8abc-012345678901",
    }));
    expect(html).not.toContain("Make an account");
    expect(html).toContain("Welcome back");
    expect(html).toContain("Continue as k***@example.test");
    expect(html).not.toContain("Sign in or create your account");
  });

  it("hands the add-link destination to every visible sign-in action", async () => {
    const destination = "/add/karan?auto=1";
    renderToStaticMarkup(
      createElement(LoginPageWithProps, {
        initialIntent: "signin",
        from: destination,
      }),
    );

    await loginEntries.google?.();
    await loginEntries.apple?.();
    await loginEntries.email?.("person@example.test");

    expect(authActions.google).toHaveBeenCalledWith(destination);
    expect(authActions.apple).toHaveBeenCalledWith(destination);
    expect(authActions.email).toHaveBeenCalledWith("person@example.test", destination);
    expect(loginEntries.passwordDestination).toBe(destination);
  });
});

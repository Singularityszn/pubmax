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
    expect(html).toContain("Sign-in isn&#x27;t working right now");
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Try again<\/button>/);
    expect(html).toContain("Browse without signing in");
    expect(html).not.toContain('aria-label="Sign-in options"');
    expect(html).not.toContain("email form");
    expect(html).not.toContain("By signing in you agree");
  });

  it("keeps the hinted loading surface while unavailable auth is resolving", () => {
    authState.current.supabaseAuthState = "unavailable";
    authState.current.loading = true;
    const html = renderToStaticMarkup(createElement(LoginPageWithProps, { sessionHint: true }));
    expect(html).toContain("loginPageSkeleton");
    expect(html).not.toContain("Sign-in isn&#x27;t working right now");
    expect(html).not.toContain("email form");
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

  it("renders the sign-in wall at /login", async () => {
    const { default: LoginRoute } = await import("@/app/login/page");
    const html = renderToStaticMarkup(
      await LoginRoute({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("email form");
    expect(html).toContain("Browse without signing in");
  });

  // The resume cookie is HttpOnly, so the route is the only reader that can
  // see it. A signed-in reader gets the card's shape, not the email door.
  it("holds the email door back for a reader with a resume cookie", async () => {
    authState.current.loading = true;
    requestCookies.set("pubmax_session_resume", "opaque-resume-value");
    const { default: LoginRoute } = await import("@/app/login/page");
    const html = renderToStaticMarkup(
      await LoginRoute({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("loginPageSkeleton");
    expect(html).not.toContain("email form");
    expect(html).not.toContain("opaque-resume-value");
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

  // Adding a second account asked for the form, so a hint must not hide it.
  it("paints the form for an added account even with a resume cookie", async () => {
    authState.current.loading = true;
    requestCookies.set("pubmax_session_resume", "opaque-resume-value");
    const { default: LoginRoute } = await import("@/app/login/page");
    const html = renderToStaticMarkup(
      await LoginRoute({ searchParams: Promise.resolve({ add: "1" }) }),
    );
    expect(html).not.toContain("loginPageSkeleton");
    expect(html).toContain("email form");
    expect(html).toContain("Add another account");
  });

  it("sends /signin to /login", async () => {
    const { default: SignInAliasPage } = await import("@/app/signin/page");
    SignInAliasPage();
    expect(navigation.redirect).toHaveBeenCalledWith("/login");
  });

  // The head is painted with the form, so it must already be the door's own
  // copy: a swap when the session answers would shift the field being typed in.
  it("paints the sign-up door's head with the form while the session resolves", () => {
    const settled = renderToStaticMarkup(
      createElement(LoginPageWithProps, { initialIntent: "signup" }),
    );
    authState.current.loading = true;
    const resolving = renderToStaticMarkup(
      createElement(LoginPageWithProps, { initialIntent: "signup" }),
    );
    const heading = (html: string) => html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1];
    expect(resolving).toContain("email form");
    expect(heading(resolving)).toBe(heading(settled));
  });

  // A keyless build has no form to arrive: the skeleton would promise a card
  // that never comes, so the not-configured notice is the whole answer.
  it("never promises a sign-in card a keyless build cannot show", () => {
    authState.current.configured = false;
    authState.current.loading = true;
    const busy = renderToStaticMarkup(createElement(LoginPage));
    expect(busy).not.toContain("loginPageSkeleton");

    authState.current.loading = false;
    const settled = renderToStaticMarkup(createElement(LoginPage));
    expect(settled).not.toContain("loginPageSkeleton");
    expect(settled).toContain("Sign-in is not available here");
    expect(settled).not.toContain("email form");
  });

  it.each(["signin", "signup"] as const)("keeps Welcome back for a returning resume cookie at the %s door", (initialIntent) => {
    authState.current.welcomeBack = { maskedEmail: "k***@example.test" };
    const html = renderToStaticMarkup(createElement(LoginPageWithProps, {
      initialIntent, from: "/pubs/venue-11wwbzz?wantToVisit=01234567-89ab-4def-8abc-012345678901",
    }));
    expect(html).not.toContain("Create an account");
    expect(html).toContain("Use a different account");
    expect(html).toContain("Continue as k***@example.test");
    expect(html).not.toContain("Sign in or create an account");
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

  it("keeps bare login OAuth calls unchanged", async () => {
    renderToStaticMarkup(createElement(LoginPage));

    await loginEntries.google?.();
    await loginEntries.apple?.();

    expect(authActions.google).toHaveBeenCalledWith();
    expect(authActions.apple).toHaveBeenCalledWith();
    expect(loginEntries.passwordDestination).toBeNull();
  });

});

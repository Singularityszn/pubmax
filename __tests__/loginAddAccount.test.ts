// Adding a SECOND account to a device that already has one.
//
// /login answers a live session with the "you are signed in" card, which is
// right for everybody except the person who came from the switcher's Add
// account: telling them they are already in answers a question they did not ask,
// and leaves them no form. `?add=1` is the one flag that changes that.

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOGIN_ADD_ACCOUNT_PARAM } from "@/lib/arrivalWelcome";

const authState = vi.hoisted(() => ({
  current: { user: null } as Record<string, unknown>,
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

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    loading: false,
    configured: true,
    socialProviders: { google: true, apple: false , microsoft: false },
    socialProvidersResolved: true,
    signInWithGoogle: vi.fn(async () => ({ error: null })),
    signInWithApple: vi.fn(async () => ({ error: null })),
    signInWithEmail: vi.fn(async () => ({ status: "sent", message: "link sent" })),
    cancelAuthAttempt: vi.fn(),
    signOut: vi.fn(async () => undefined),
    welcomeBack: null,
    resumeSignIn: vi.fn(),
    ...authState.current,
  }),
}));

vi.mock("@/components/auth/MagicLinkForm", () => ({
  default: () => createElement("form", { className: "authMagicLink" }, "email form"),
}));

vi.mock("@/components/auth/SocialSignInButtons", () => ({
  default: () => createElement("div", { className: "authProviders" }, "social"),
}));

vi.mock("@/components/auth/HandlePasswordSignIn", () => ({
  default: () => createElement("div", { className: "authHandlePassword" }, "password"),
}));

import LoginPage from "@/components/auth/LoginPage";
import LoginRoute from "@/app/login/page";

const SIGNED_IN = {
  user: { email: "karan@example.test", user_metadata: { full_name: "Karan" } },
};

afterEach(() => {
  authState.current = { user: null };
});

function markup(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(LoginPage, props));
}

describe("the add-account door", () => {

  it("answers a live session with the signed-in card without the flag", () => {
    authState.current = SIGNED_IN;
    const html = markup({ from: "/today" });

    expect(html).toContain("Your account");
    expect(html).not.toContain("Add another account");
    expect(html).not.toContain("authMagicLink");
  });

  it("is the ordinary sign-in page when nobody is signed in", () => {
    const html = markup({ addAccount: true });

    // The flag says "I already have a session". Without one there is nothing to
    // add to, so the page is exactly the door it always was.
    expect(html).toContain("Sign in or create an account");
    expect(html).not.toContain("Welcome back");
    expect(html).not.toContain("Add another account");
    expect(html).toContain("authMagicLink");
  });

  it("is read on the server, so the form is there on first paint", async () => {
    const page = async (params: Record<string, string>) =>
      (await LoginRoute({ searchParams: Promise.resolve(params) })) as ReactElement<{ addAccount: boolean }>;

    expect((await page({ [LOGIN_ADD_ACCOUNT_PARAM]: "1" })).props.addAccount).toBe(true);
    expect((await page({ [LOGIN_ADD_ACCOUNT_PARAM]: "true" })).props.addAccount).toBe(false);
    expect((await page({})).props.addAccount).toBe(false);
  });

  it("never offers to set a password, signed in or out", () => {
    // Creating a password is a signed-in act on the account hub. This page is
    // reachable with no session at all.
    expect(markup()).not.toMatch(/new-password/i);
    authState.current = SIGNED_IN;
    expect(markup({ addAccount: true })).not.toMatch(/new-password/i);
  });
});

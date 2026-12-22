// Adding a SECOND account to a device that already has one.
//
// /login answers a live session with the "you are signed in" card, which is
// right for everybody except the person who came from the switcher's Add
// account: telling them they are already in answers a question they did not ask,
// and leaves them no form. `?add=1` is the one flag that changes that.

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOGIN_ADD_ACCOUNT_PARAM, parseAddAccount } from "@/lib/arrivalWelcome";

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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    loading: false,
    configured: true,
    clerkIntegrationConfigured: false,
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
  it("only an explicit add=1 asks for it", () => {
    expect(parseAddAccount("1")).toBe(true);
    expect(parseAddAccount("true")).toBe(false);
    expect(parseAddAccount(null)).toBe(false);
    expect(LOGIN_ADD_ACCOUNT_PARAM).toBe("add");
  });

  it("offers the form to a live session, and says both accounts stay", () => {
    authState.current = SIGNED_IN;
    const html = markup({ addAccount: true, from: "/today" });

    expect(html).toContain("Add another account");
    expect(html).toContain("authMagicLink");
    expect(html).toContain("switch between them");
    // The signed-in card would be the dead end this flag exists to remove.
    expect(html).not.toContain("You are signed in");
    expect(html).not.toContain("Continue to the map");
  });

  it("answers a live session with the signed-in card without the flag", () => {
    authState.current = SIGNED_IN;
    const html = markup({ from: "/today" });

    expect(html).toContain("You are signed in");
    expect(html).not.toContain("Add another account");
    expect(html).not.toContain("authMagicLink");
  });

  it("names the signed-in person once, with their handle, and prints the email once", () => {
    authState.current = {
      user: { email: "karan@example.test", user_metadata: { full_name: "Karan Mano" } },
      handle: "karan_m",
    };
    const html = markup({ from: "/today" });

    // Name, then the handle they are found by, then the login as plumbing.
    expect(html).toContain('class="loginPageWho">Karan Mano<');
    expect(html).toContain('class="loginPageHandle">@karan_m<');
    expect(html.match(/karan@example\.test/g)).toHaveLength(1);
    expect(html.indexOf("loginPageHandle")).toBeLessThan(html.indexOf("loginPageEmail"));
  });

  it("leads with the handle, not the email, for an account with no name", () => {
    authState.current = {
      user: { email: "karan@example.test", user_metadata: {} },
      handle: "karan_m",
    };
    const html = markup({ from: "/today" });

    expect(html).toContain('class="loginPageWho">@karan_m<');
    // The handle is the name here, so it is not printed a second time.
    expect(html).not.toContain("loginPageHandle");
    expect(html.match(/karan@example\.test/g)).toHaveLength(1);
    // The face letter comes from the handle, never from the login address.
    expect(html).toContain(">K</span>");
  });

  it("falls back to the email only when there is neither a name nor a handle", () => {
    authState.current = {
      user: { email: "karan@example.test", user_metadata: {} },
      handle: null,
    };
    const html = markup({ from: "/today" });

    expect(html).toContain('class="loginPageWho">karan@example.test<');
    // Once, not twice: the line under the name is for what the name is not.
    expect(html.match(/karan@example\.test/g)).toHaveLength(1);
  });

  it("is the ordinary sign-in page when nobody is signed in", () => {
    const html = markup({ addAccount: true });

    // The flag says "I already have a session". Without one there is nothing to
    // add to, so the page is exactly the door it always was.
    expect(html).toContain("Sign in or create your account");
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

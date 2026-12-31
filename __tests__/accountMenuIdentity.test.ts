// The nav account menu is an identity card, not a settings list. A truncated
// email with one Sign out button beside it told a person nothing about who
// PUBMAXX thinks they are, and offered nowhere to go.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import AccountMenu from "@/components/auth/AccountMenu";
import SignInButton from "@/components/auth/SignInButton";

const authState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => authState.current }));

afterEach(() => {
  authState.current = {};
});

const session = {
  loading: false,
  configured: true,
  supabaseAuthState: "signed-out",
  socialProviders: { google: false, apple: false , microsoft: false },
  signInWithGoogle: async () => ({}),
  signInWithApple: async () => ({}),
  signInWithEmail: async () => ({}),
  cancelAuthAttempt: () => {},
  signOut: async () => {},
};

function menuMarkup(overrides: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(AccountMenu, {
      id: "account-menu",
      name: "Night Owl",
      handle: "night_person",
      email: "someone.with.a.long.address@example.com",
      onSignOut: () => {},
      ...overrides,
    }),
  );
}

describe("account card", () => {

  it("wears the owned avatar, and one initial when there is none", () => {
    expect(menuMarkup({ avatarUrl: "/avatars/night_person.jpg" })).toContain(
      "/avatars/night_person.jpg",
    );

    const fallback = menuMarkup();
    expect(fallback).not.toContain("<img");
    expect(fallback).toContain(">N</span>");
    expect(menuMarkup({ name: "Élodie" })).toContain(">É</span>");
  });

  it("offers the three places a person goes, plus the way out", () => {
    const html = menuMarkup();

    expect(html).toContain('href="/u/night_person"');
    expect(html).toContain('href="/u/night_person#wanted"');
    expect(html).toContain('href="/u/night_person?edit=1"');
    expect(html).toContain("Your profile");
    expect(html).toContain("Your pubs to try");
    expect(html).toContain("Edit profile");
    expect(html).toContain("Sign out");
  });

  it("sends an unclaimed account to the surface that claims a handle", () => {
    const html = menuMarkup({ handle: null });

    expect(html).toContain("Claim your @handle");
    expect(html).toContain('href="/u/you"');
    expect(html).toContain('href="/u/you?edit=1"');
  });
});

describe("nav account control", () => {
  it("does not substitute a provider picture for an account's missing profile photo", () => {
    authState.current = {
      ...session,
      user: { id: "second-account", email: "second@example.test", user_metadata: {
        full_name: "Second Account", avatar_url: "/photos/main-account.jpg",
      } },
      handle: "second_account",
    };
    const html = renderToStaticMarkup(createElement(SignInButton, { compact: true }));
    expect(html).not.toContain("/photos/main-account.jpg");
    expect(html).toContain('data-initials="S"');
  });

  it("offers the account disclosure when signed in", () => {
    authState.current = {
      ...session,
      user: { email: "someone@example.com", user_metadata: { full_name: "Night Owl" } },
      handle: "night_person",
    };
    const html = renderToStaticMarkup(createElement(SignInButton, { compact: true }));

    expect(html).toContain("Account");
    expect(html).toContain("Account options for @night_person");
    // The card only mounts on a tap, so a closed nav leaks no address.
    expect(html).not.toContain("someone@example.com");
  });

  it("offers sign-in and no account pages when signed out", () => {
    authState.current = { ...session, user: null, handle: null };
    const html = renderToStaticMarkup(createElement(SignInButton, { compact: true }));

    expect(html).toContain("Sign in");
    expect(html).not.toContain("Sign out");
    expect(html).not.toContain("Your profile");
  });

  it("names the chip from the person, and never from the first letter of their login", () => {
    authState.current = {
      ...session,
      user: { email: "alice@example.test", user_metadata: {} },
      handle: "qa_alice",
    };
    const html = renderToStaticMarkup(createElement(SignInButton, { compact: true }));

    // No profile card has landed yet: the claimed handle stands in, so the chip
    // reads Q for qa_alice and the label is the handle, never the email.
    expect(html).toContain("Account options for @qa_alice");
    expect(html).toContain('data-initials="Q"');
    expect(html).not.toContain('data-initials="A"');
    expect(html).not.toContain("alice@example.test");
  });
});

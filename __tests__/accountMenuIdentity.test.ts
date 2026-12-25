// The nav account menu is an identity card, not a settings list. A truncated
// email with one Sign out button beside it told a person nothing about who
// PUBMAXX thinks they are, and offered nowhere to go.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import AccountMenu from "@/components/auth/AccountMenu";

const authState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => authState.current }));

afterEach(() => {
  authState.current = {};
});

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

  it("wears the owned avatar, and initials when there is none", () => {
    expect(menuMarkup({ avatarUrl: "/avatars/night_person.jpg" })).toContain(
      "/avatars/night_person.jpg",
    );

    const fallback = menuMarkup();
    expect(fallback).not.toContain("<img");
    expect(fallback).toContain(">NO</span>");
  });
});

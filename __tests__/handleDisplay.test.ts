import { describe, expect, it } from "vitest";

import {
  DELETED_USER_LABEL,
  displayHandle,
  dropAuthorLabel,
  handleOnly,
  isDeletedUserHandle,
  personLabel,
  profileHref,
} from "@/lib/handleDisplay";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";

describe("displayHandle", () => {
  it("prepends a single @ to a bare handle", () => {
    expect(displayHandle("wapping_wall_ted")).toBe("@wapping_wall_ted");
  });

  it("does NOT double the @ when the handle already carries one (the bug)", () => {
    // The confirmed live bug: seeds like @wapping_wall_ted rendered as "@@…".
    expect(displayHandle("@wapping_wall_ted")).toBe("@wapping_wall_ted");
  });

  it("collapses multiple leading @s to exactly one", () => {
    expect(displayHandle("@@x")).toBe("@x");
    expect(displayHandle("@@@london_w4")).toBe("@london_w4");
  });

  it("lowercases a seeded @London_W4 handle", () => {
    expect(displayHandle("@London_W4")).toBe("@london_w4");
  });

  it("strips characters outside the handle alphabet", () => {
    expect(displayHandle("@Old Ken!")).toBe("@oldken");
  });

  it("falls back to @anon for empty / whitespace / nullish input", () => {
    expect(displayHandle("")).toBe("@anon");
    expect(displayHandle("   ")).toBe("@anon");
    expect(displayHandle("@")).toBe("@anon");
    expect(displayHandle("@@@")).toBe("@anon");
    expect(displayHandle(null)).toBe("@anon");
    expect(displayHandle(undefined)).toBe("@anon");
  });

  it("never yields a double @ for any of these inputs", () => {
    const inputs: Array<string | null | undefined> = [
      "wapping_wall_ted",
      "@wapping_wall_ted",
      "@@x",
      "@@@london_w4",
      "@London_W4",
      "@Old Ken!",
      "",
      "   ",
      "@",
      "@@@",
      null,
      undefined,
    ];
    for (const input of inputs) {
      expect(displayHandle(input)).not.toContain("@@");
    }
  });
});

describe("handleOnly", () => {
  it("returns the bare normalized handle with no @", () => {
    expect(handleOnly("@Wapping_Wall_Ted")).toBe("wapping_wall_ted");
    expect(handleOnly("old_ken")).toBe("old_ken");
  });

  it("is safe for a /u/<handle> URL — never leading @, never empty", () => {
    // A profile link built as `/u/${handleOnly(raw)}` must not carry a stray @
    // and must not point at "/u/".
    expect(`/u/${handleOnly("@London_W4")}`).toBe("/u/london_w4");
    expect(handleOnly("")).toBe("anon");
    expect(handleOnly(null)).toBe("anon");
    expect(handleOnly("@")).toBe("anon");
    expect(handleOnly("@London_W4")).not.toContain("@");
  });
});

describe("dropAuthorLabel", () => {
  it("shows a withheld or missing author as the label, with no @", () => {
    for (const raw of [ANON_HANDLE_LABEL, "", "   ", "@", null, undefined]) {
      expect(dropAuthorLabel(raw)).toBe("a PUBMAXXER");
    }
  });

  it("shows a named author as their @handle", () => {
    expect(dropAuthorLabel("@London_W4")).toBe("@london_w4");
  });
});

// Account deletion (0306) swaps a deleted person's handle in shared rows for a
// marker: "x" and 20 hex characters. No live account can claim that shape.
describe("a deleted person in a shared row", () => {
  const marker = "x0123456789abcdef0123";

  it("reads as a deleted user, with no @ and no profile link", () => {
    expect(isDeletedUserHandle(marker)).toBe(true);
    expect(personLabel(marker)).toBe(DELETED_USER_LABEL);
    expect(profileHref(marker)).toBeNull();
  });

  it("keeps a live handle as its @handle and its profile link", () => {
    for (const live of ["x0123456789abcdef012", "x0123456789abcdef01234", "x0123456789abcdef012g", "sam"]) {
      expect(isDeletedUserHandle(live)).toBe(false);
      expect(personLabel(live)).toBe(`@${live}`);
      expect(profileHref(live)).toBe(`/u/${live}`);
    }
  });

  it("links nowhere for an empty handle", () => {
    expect(profileHref("")).toBeNull();
  });
});

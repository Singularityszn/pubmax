import { describe, expect, it } from "vitest";

import {
  HANDLE_PASSWORD_GENERIC_ERROR,
  checkPassword,
  meetsPasswordPolicy,
} from "@/lib/passwordPolicy";

const GOOD = "Pubmaxx1!";

describe("password policy rules", () => {
  it("accepts a password that clears every rule", () => {
    expect(checkPassword(GOOD)).toEqual({ ok: true });
    expect(meetsPasswordPolicy(GOOD)).toBe(true);
  });
});

describe("the copy", () => {
  it("keeps the sign-in refusal opaque about which half was wrong", () => {
    expect(HANDLE_PASSWORD_GENERIC_ERROR).toBe("Handle or password is wrong.");
  });
});

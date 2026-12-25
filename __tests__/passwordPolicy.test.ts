import { describe, expect, it } from "vitest";

import {
  HANDLE_PASSWORD_GENERIC_ERROR,
  MIN_PASSWORD_LENGTH,
  PASSWORD_RULES,
  checkPassword,
  passwordRuleResults,
} from "@/lib/passwordPolicy";

const GOOD = "Pubmaxx1!";

describe("password policy rules", () => {
  it("accepts a password that clears every rule", () => {
    expect(checkPassword(GOOD)).toEqual({ ok: true });
  });

  it("refuses a password under the minimum length", () => {
    const short = "Ab1!";
    expect(short.length).toBeLessThan(MIN_PASSWORD_LENGTH);
    const result = checkPassword(short);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failed).toContain("length");
  });

  it("refuses a password with no capital letter", () => {
    const result = checkPassword("pubmaxx1!");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failed).toEqual(["capital"]);
  });

  it("refuses a password with no number", () => {
    const result = checkPassword("Pubmaxxx!");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failed).toEqual(["number"]);
  });

  it("refuses a password with no special character", () => {
    const result = checkPassword("Pubmaxx12");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failed).toEqual(["special"]);
  });

  it("names every failed rule at once", () => {
    const result = checkPassword("abc");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failed).toEqual(["length", "capital", "number", "special"]);
    }
  });

  it("treats a non-string as a password that clears nothing", () => {
    for (const value of [null, undefined, 42, {}]) {
      const result = checkPassword(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.failed).toHaveLength(PASSWORD_RULES.length);
    }
  });

  it("counts a non-ASCII capital and digit, because the rule says capital and number", () => {
    expect(checkPassword("Ünicode1!").ok).toBe(true);
    expect(checkPassword("ünicode1!").ok).toBe(false);
  });

  it("counts any non-letter, non-number as the special character", () => {
    for (const symbol of ["!", "@", "#", "-", "_", " ", "£", "~"]) {
      expect(checkPassword(`Pubmaxx1${symbol}`).ok).toBe(true);
    }
  });
});

describe("the live ticks", () => {

  it("turns each rule on as it is met", () => {
    const met = (value: string) =>
      passwordRuleResults(value)
        .filter((rule) => rule.met)
        .map((rule) => rule.id);
    expect(met("")).toEqual([]);
    expect(met("pubmaxxx")).toEqual(["length"]);
    expect(met("Pubmaxxx")).toEqual(["length", "capital"]);
    expect(met("Pubmaxx1")).toEqual(["length", "capital", "number"]);
    expect(met(GOOD)).toEqual(["length", "capital", "number", "special"]);
  });
});

describe("the copy", () => {

  it("keeps the sign-in refusal opaque about which half was wrong", () => {
    expect(HANDLE_PASSWORD_GENERIC_ERROR).toBe("Handle or password is wrong.");
  });
});

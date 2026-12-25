import { describe, expect, it } from "vitest";

import {
  shouldOfferPasswordPrompt,
  type PasswordPromptInputs,
} from "@/lib/passwordPrompt";

/** An account that IS owed the ask: every gate open, no password, not asked. */
const OWED: PasswordPromptInputs = {
  configured: true,
  accountId: "acct-1",
  identityResolved: true,
  handle: "karan",
  hasPassword: false,
  answered: false,
};

describe("shouldOfferPasswordPrompt", () => {
  it("offers the ask when a password is the actual thing missing", () => {
    expect(shouldOfferPasswordPrompt(OWED)).toBe(true);
  });

  it("never offers when the password read could not answer", () => {
    // The tri-state law: null is "we could not look", not "you have none".
    // Telling an owner who HAS a password to create one is the defect this
    // separation exists to prevent.
    expect(shouldOfferPasswordPrompt({ ...OWED, hasPassword: null })).toBe(false);
  });
});

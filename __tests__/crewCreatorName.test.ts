import { describe, expect, it } from "vitest";

import { creatorNameFromAccount } from "@/lib/crew";

// Battle test L05: this name is the PUBLIC host name on the plan, the share
// card and the unfurler. It used to default to the account's email local part,
// so a link that reached a whole group announced "pentest.alice is planning a
// night out".
describe("creatorNameFromAccount", () => {
  it("never reaches for the email address", () => {
    expect(creatorNameFromAccount({
      handle: null,
      user: {
        user_metadata: {},
        // The shape the old rule read from, kept here so a reader who puts it
        // back sees this test fail rather than a stranger's inbox name.
        ...({ email: "pentest.alice@example.com" } as Record<string, unknown>),
      },
    })).toBe("");
    expect(creatorNameFromAccount({ handle: null, user: null })).toBe("");
  });
});

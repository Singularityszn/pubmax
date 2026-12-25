import { describe, expect, it } from "vitest";

import * as composer from "@/components/identity/ContributionGateDialog";

describe("account-scoped contribution composers", () => {
  it("isolates A's draft from B and restores it only for A", () => {
    const readDraft = Reflect.get(composer, "readAccountScopedDraft");
    const writeDraft = Reflect.get(composer, "writeAccountScopedDraft");

    expect(readDraft).toEqual(expect.any(Function));
    expect(writeDraft).toEqual(expect.any(Function));
    if (typeof readDraft !== "function" || typeof writeDraft !== "function") {
      return;
    }

    const empty = () => ({ reason: "" });
    let drafts = {};
    drafts = writeDraft(drafts, "account-a", empty, { reason: "A's draft" });

    expect(readDraft(drafts, "account-b", empty)).toEqual({ reason: "" });
    drafts = writeDraft(drafts, "account-b", empty, { reason: "B's draft" });
    expect(readDraft(drafts, "account-b", empty)).toEqual({
      reason: "B's draft",
    });
    expect(readDraft(drafts, "account-a", empty)).toEqual({
      reason: "A's draft",
    });
  });
});

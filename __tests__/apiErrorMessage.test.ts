import { describe, expect, it } from "vitest";

import {
  findYourLotInviteFailureMessage,
  INVITE_LINK_FALLBACK_MESSAGE,
} from "@/lib/apiErrorMessage";

describe("FindYourLot invite failure copy", () => {
  it("uses fallback for a structured error without leaking object coercion", () => {
    const message = findYourLotInviteFailureMessage(
      { error: { code: "X" } },
      true,
    );

    expect(message).toBe(INVITE_LINK_FALLBACK_MESSAGE);
    expect(message).not.toContain("[object Object]");
  });
});

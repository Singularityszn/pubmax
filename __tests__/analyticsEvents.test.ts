
import { describe, expect, it } from "vitest";

import {
  sanitizeEvent,
} from "@/lib/analyticsEvents";

describe("invite loop events", () => {

  it("never carries a guest display name, device id, or invite token", () => {
    const ev = sanitizeEvent("invite_rsvp_submitted", {
      status: "going",
      isUpdate: false,
      displayName: "Jamie",
      submitterHash: "abc123", replyAs: "Jamie",
      inviteToken: "one-use-token",
    });
    expect(ev).toEqual({ name: "invite_rsvp_submitted", props: { status: "going", isUpdate: false } });
  });
});


import { describe, expect, it } from "vitest";

import {
  isKnownEvent,
  sanitizeEvent,
} from "@/lib/analyticsEvents";

describe("invite loop events", () => {
  it("registers all five invite-loop events", () => {
    expect(isKnownEvent("plan_invite_link_copied")).toBe(true);
    expect(isKnownEvent("plan_invite_link_rotated")).toBe(true);
    expect(isKnownEvent("invite_page_viewed")).toBe(true);
    expect(isKnownEvent("invite_rsvp_submitted")).toBe(true);
    expect(isKnownEvent("invite_map_opened")).toBe(true);
  });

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

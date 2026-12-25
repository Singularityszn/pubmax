// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { pintDropAuthorValue } from "@/lib/pintDropComposerIdentity";

describe("venue-sheet Pint Drop author", () => {

  it("keeps keyless demo drafts available when no account handle exists", () => {
    expect(
      pintDropAuthorValue({
        accountHandle: null,
        draftHandle: "demo_drinker",
        signedIn: false,
        identityReady: false,
      }),
    ).toEqual({
      handle: "demo_drinker",
      accountOwned: false,
      canSubmit: true,
    });
  });

  it("blocks a signed-out Pint Drop when account auth is configured", () => {
    const configuredAuthInput = {
      accountHandle: null,
      draftHandle: "self_asserted",
      signedIn: false,
      identityReady: true,
      authRequired: true,
    };

    expect(pintDropAuthorValue(configuredAuthInput)).toEqual({
      handle: "",
      accountOwned: false,
      canSubmit: false,
    });
  });

  it("does not let a stale local draft override account ownership", () => {
    expect(
      pintDropAuthorValue({
        accountHandle: "night_owl",
        draftHandle: "old_device_handle",
        signedIn: true,
        identityReady: true,
      }),
    ).toEqual({
      handle: "night_owl",
      accountOwned: true,
      canSubmit: true,
    });
  });

  it("does not expose a stale local handle while signed-in identity is unresolved", () => {
    expect(
      pintDropAuthorValue({
        accountHandle: null,
        draftHandle: "old_device_handle",
        signedIn: true,
        identityReady: false,
      }),
    ).toEqual({
      handle: "",
      accountOwned: false,
      canSubmit: false,
    });
  });

  it("blocks signed-in submission until profile identity is ready", () => {
    expect(
      pintDropAuthorValue({
        accountHandle: null,
        draftHandle: "old_device_handle",
        signedIn: true,
        identityReady: true,
      }),
    ).toEqual({
      handle: "",
      accountOwned: false,
      canSubmit: false,
    });
  });
});

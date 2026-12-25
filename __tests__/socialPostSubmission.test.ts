import { describe, expect, it } from "vitest";

import {
  parseSocialCreateSubmission,
  parseSocialEditSubmission,
} from "@/lib/socialPostSubmission";

describe("Social post submission boundary", () => {
  it("accepts tags without a photo and rejects missing alt text and client media keys", () => {
    expect(parseSocialCreateSubmission({
      kind: "standard",
      visibility: "friends",
      body: "Words",
      commentPolicy: "friends",
      tagHandles: ["bob"],
    }, false)).toMatchObject({ ok: true, tagHandles: ["bob"] });
    expect(parseSocialCreateSubmission({
      kind: "standard",
      visibility: "friends",
      body: "Words",
      commentPolicy: "friends",
    }, true)).toMatchObject({ ok: false, code: "PHOTO_ALT_REQUIRED" });
    expect(parseSocialCreateSubmission({
      kind: "standard",
      visibility: "friends",
      body: "Words",
      commentPolicy: "friends",
      mediaId: "11111111-1111-4111-8111-111111111111",
      objectKey: "social/forged/image.jpg",
    }, false)).toMatchObject({ ok: false, code: "INVALID_POST" });
  });

  it("parses edit CAS and explicit photo removal without accepting a media reference", () => {
    expect(parseSocialEditSubmission({
      expectedMutationVersion: 7,
      visibility: "public",
      removePhoto: true,
    }, false)).toEqual({
      ok: true,
      expectedMutationVersion: 7,
      changes: { visibility: "public" },
      moderationSensitive: true,
      removePhoto: true,
      photoAltText: null,
      tagHandles: [],
      tagsProvided: false,
    });
    expect(parseSocialEditSubmission({
      expectedMutationVersion: 7,
      photo: { mediaId: "11111111-1111-4111-8111-111111111111" },
    }, false)).toMatchObject({ ok: false, code: "INVALID_POST" });
    expect(parseSocialEditSubmission({
      expectedMutationVersion: 7,
      body: "Words",
      tagHandles: ["bob"],
    }, false)).toMatchObject({ ok: true, tagHandles: ["bob"], tagsProvided: true });
    expect(parseSocialEditSubmission({
      expectedMutationVersion: 7,
      photoAltText: "  Corrected description  ",
    }, false)).toEqual({
      ok: true,
      expectedMutationVersion: 7,
      changes: {},
      moderationSensitive: true,
      removePhoto: false,
      photoAltText: "Corrected description",
      tagHandles: [],
      tagsProvided: false,
    });
  });
});

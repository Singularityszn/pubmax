import { describe, expect, it } from "vitest";

import {
  MOMENT_MAX_PHOTO_BYTES,
  replaceMomentMediaWithEditedBlob,
  type EditedMomentPhotoResult,
} from "@/lib/momentPhotoEditor";
import * as momentPhotoEditor from "@/lib/momentPhotoEditor";
import type { MomentMediaDraft } from "@/lib/momentDraft";
import { validatePhoto } from "@/lib/pintDropsStore";
import { UPLOAD_PHOTO_MAX_BYTES, UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";

function media(overrides: Partial<MomentMediaDraft> = {}): MomentMediaDraft {
  return {
    id: "photo-1",
    type: "image",
    name: "night.jpg",
    mimeType: "image/jpeg",
    size: 10,
    blob: new Blob(["original"], { type: "image/jpeg" }),
    objectUrl: "blob:original",
    width: null,
    height: null,
    focalX: 0.5,
    focalY: 0.5,
    alt: "Friends outside the pub",
    ...overrides,
  };
}

function edited(blob: Blob): EditedMomentPhotoResult {
  return { blob };
}

describe("Moment photo editor output", () => {
  it("replaces selected photo bytes while preserving identity and alt text", () => {
    const original = media();
    const result = replaceMomentMediaWithEditedBlob(original, edited(new Blob(["edited"], { type: "image/jpeg" })));

    expect(result.error).toBeNull();
    expect(result.media.id).toBe(original.id);
    expect(result.media.alt).toBe(original.alt);
    expect(result.media.name).toBe("night-edited.jpg");
    expect(result.media.mimeType).toBe("image/jpeg");
    expect(result.media.size).toBe(6);
    expect(result.media.blob).not.toBe(original.blob);
    expect(result.media.objectUrl).toMatch(/^blob:/);
  });

  it("accepts edited photos through the wire upload boundary, and no looser", () => {
    // The boundary is the wire limit (lib/uploadBodyLimit.ts): a looser number
    // here would let the editor hand the route a body the platform refuses.
    expect(MOMENT_MAX_PHOTO_BYTES).toBe(UPLOAD_PHOTO_MAX_BYTES);
    const accepted = new Blob([new Uint8Array(MOMENT_MAX_PHOTO_BYTES)], { type: "image/jpeg" });
    const rejected = new Blob([new Uint8Array(MOMENT_MAX_PHOTO_BYTES + 1)], { type: "image/jpeg" });
    const original = media();

    const acceptedResult = replaceMomentMediaWithEditedBlob(original, edited(accepted));
    const rejectedResult = replaceMomentMediaWithEditedBlob(original, edited(rejected));

    expect(acceptedResult.error).toBeNull();
    expect(acceptedResult.media.size).toBe(MOMENT_MAX_PHOTO_BYTES);
    expect(rejectedResult.media).toBe(original);
    expect(rejectedResult.error).toMatch(/4\u00a0MB/);
    expect(validatePhoto(accepted.type, accepted.size, MOMENT_MAX_PHOTO_BYTES)).toBeNull();
    // ONE SPELLING OF THE FIGURE. The store's refusal printed "4MB" while the
    // boundary above it printed "4 MB" for the same number; both now read
    // UPLOAD_PHOTO_MAX_LABEL through uploadPhotoSizeLabel.
    expect(validatePhoto(rejected.type, rejected.size, MOMENT_MAX_PHOTO_BYTES)).toMatch(
      new RegExp(UPLOAD_PHOTO_MAX_LABEL),
    );
  });
});

describe("first-party Moment decoration", () => {
  it("keeps one drawing pointer authoritative until it ends", () => {
    const claim = (momentPhotoEditor as typeof momentPhotoEditor & {
      claimMomentDrawPointer?: (active: number | null, candidate: number) => number;
    }).claimMomentDrawPointer;
    const release = (momentPhotoEditor as typeof momentPhotoEditor & {
      releaseMomentDrawPointer?: (active: number | null, candidate: number) => number | null;
    }).releaseMomentDrawPointer;
    const mayAppend = (momentPhotoEditor as typeof momentPhotoEditor & {
      mayAppendMomentDrawPreview?: (active: number | null, candidate: number) => boolean;
    }).mayAppendMomentDrawPreview;

    expect(typeof claim).toBe("function");
    expect(typeof release).toBe("function");
    expect(typeof mayAppend).toBe("function");
    expect(claim?.(null, 7)).toBe(7);
    expect(claim?.(7, 8)).toBe(7);
    expect(release?.(7, 8)).toBe(7);
    expect(release?.(7, 7)).toBeNull();
    expect(mayAppend?.(null, 7)).toBe(true);
    expect(mayAppend?.(7, 8)).toBe(false);
  });
});

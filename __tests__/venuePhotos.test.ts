// The pub photo wall's policy, and the sentences it is allowed to say.
//
// Everything here is pure, so it is tested without a browser, a database or a
// storage client. The store and the route tests pin what happens to a photo;
// this pins what a photo is ALLOWED to be.

import { describe, expect, it } from "vitest";

import {
  cleanVenuePhotoCaption,
  isVenuePhotoServingKey,
  isVenuePhotoVenueId,
  parseVenuePhotoCursor,
} from "@/lib/venuePhotos";

describe("a photo's storage keys", () => {
  it("recognises only the exact serving key for that venue and photo", () => {
    expect(isVenuePhotoServingKey("venue-abc", "photo-1", "venue-photos/venue-abc/photo-1.jpg")).toBe(true);
    // Another venue's folder, the staging lane, and a path walk are all refused.
    expect(isVenuePhotoServingKey("venue-abc", "photo-1", "venue-photos/other/photo-1.jpg")).toBe(false);
    expect(isVenuePhotoServingKey("venue-abc", "photo-1", "venue-photos/venue-abc/photo-1.staging.jpg")).toBe(false);
    expect(isVenuePhotoServingKey("venue-abc", "photo-1", "avatars/venue-abc/photo-1.jpg")).toBe(false);
  });
});

describe("a venue id that reaches a storage key", () => {
  it("refuses anything that could walk out of the venue's folder", () => {
    for (const id of ["", "../secrets", "a/b", "venue id", "..", "/leading", "a".repeat(65)]) {
      expect(isVenuePhotoVenueId(id), id).toBe(false);
    }
  });
});

describe("a caption", () => {
  it("strips angle brackets and control characters", () => {
    expect(cleanVenuePhotoCaption("<b>pint</b>")).toBe("bpint/b");
    expect(cleanVenuePhotoCaption("a\u0000b")).toBe("a b");
  });
});

describe("the wall's order and its pages", () => {
  it("refuses a cursor date that would reshape the keyset filter", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    // Date.parse accepts both of these, so the old check let them through.
    expect(parseVenuePhotoCursor(`Jan 1 2026 (a,b)|${id}`)).toBeNull();
    expect(parseVenuePhotoCursor(`1 Jan 2026, 10:00|${id}`)).toBeNull();
  });

  it("refuses a cursor whose id is not a uuid, since it lands in a uuid filter (LIB-S7)", () => {
    const at = "2026-08-09T18:00:00.000Z";
    expect(parseVenuePhotoCursor(`${at}|id`)).toBeNull();
    expect(parseVenuePhotoCursor(`${at}|not-a-uuid`)).toBeNull();
    expect(parseVenuePhotoCursor(`${at}|11111111-1111-4111-8111-111111111111,id.gt.0`)).toBeNull();
    expect(parseVenuePhotoCursor(`${at}|11111111-1111-4111-8111-11111111111)`)).toBeNull();
    expect(parseVenuePhotoCursor(`${at}|11111111-1111-4111-8111-111111111111`)).toEqual({
      createdAt: at,
      id: "11111111-1111-4111-8111-111111111111",
    });
  });
});

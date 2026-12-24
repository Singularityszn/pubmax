// The database's half of the wall's promises.
//
// Three of the app's rules are only real if the schema says them too, because
// the service role is the write path and a bug in one store call would
// otherwise be a row nobody can explain: the object key belongs to this venue
// and this photo, the tag is on the app's closed taxonomy, and the actor is the
// author's own profile. The fourth is the tombstone: an account that leaves
// takes its wall photos and their bytes with it.
//
// This reads the SQL rather than a database, so it runs in the ordinary suite.
// The captain applies migrations; agents ship SQL only.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DRINK_CATEGORIES } from "@/lib/drinks";
import { VENUE_PHOTO_CAPTION_MAX, venuePhotoServingKey } from "@/lib/venuePhotos";

const ROOT = process.cwd();
const FORWARD = readFileSync(
  join(ROOT, "supabase/migrations/20260809160000_0098_venue_photos.sql"),
  "utf8",
);

describe("the wall's table", () => {
  it("pins the object key to this venue and this photo", () => {
    expect(FORWARD).toContain(
      "check (object_key = ('venue-photos/' || venue_id || '/' || id::text || '.jpg'))",
    );
    // The same string the app builds, so neither side restates a path.
    expect(venuePhotoServingKey("VENUE", "PHOTO")).toBe("venue-photos/VENUE/PHOTO.jpg");
  });

  it("repeats the app's closed drink taxonomy exactly", () => {
    const listed = FORWARD.match(
      /add constraint venue_photos_drink_category_check[\s\S]*?in \(([\s\S]*?)\)\s*\)/,
    )?.[1];
    expect(listed).toBeTruthy();
    const inSql = [...(listed ?? "").matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    // A new category needs a migration. That is the point of a closed set.
    expect([...inSql].sort()).toEqual([...DRINK_CATEGORIES].sort());
  });

  it("caps the caption at the same length the app does", () => {
    expect(FORWARD).toContain(`check (char_length(caption) <= ${VENUE_PHOTO_CAPTION_MAX})`);
  });
});

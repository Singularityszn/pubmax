import { describe, expect, it } from "vitest";

import {
  DRINK_WALL_CATEGORIES,
  DRINK_WALL_DOG_NEEDS_PUB_LINE,
  validateDrinkWallSubmission,
} from "@/lib/drinkWall";
import { validateVenuePhotoSubmission } from "@/lib/venuePhotos";

describe("the Dog wall category", () => {
  it("is in the closed set", () => {
    expect(DRINK_WALL_CATEGORIES).toContain("dog");
  });

  it("is accepted by the photo wall upload validator with its pub", () => {
    const answer = validateDrinkWallSubmission({
      wallCategory: "dog",
      venueId: "venue-abc",
      drinkCategory: "beer",
      caption: "Biscuit",
    });
    expect(answer.ok).toBe(true);
    if (answer.ok) {
      expect(answer.value.wallCategory).toBe("dog");
      expect(answer.value.venueId).toBe("venue-abc");
      expect(answer.value.drinkCategory).toBe(null);
    }
  });

  it("is refused without a pub, because the page names where the dog was met", () => {
    expect(validateDrinkWallSubmission({ wallCategory: "dog" })).toEqual({
      ok: false,
      error: DRINK_WALL_DOG_NEEDS_PUB_LINE,
    });
  });

  it("is accepted by a pub's own photo wall, which still defaults to a pint", () => {
    const dog = validateVenuePhotoSubmission({ venueId: "venue-abc", wallCategory: "dog", drinkCategory: "beer" });
    expect(dog.ok && dog.value.wallCategory).toBe("dog");
    expect(dog.ok && dog.value.drinkCategory).toBe(null);
    const pint = validateVenuePhotoSubmission({ venueId: "venue-abc" });
    expect(pint.ok && pint.value.wallCategory).toBe("pint");
    const other = validateVenuePhotoSubmission({ venueId: "venue-abc", wallCategory: "london" });
    expect(other.ok && other.value.wallCategory).toBe("pint");
  });
});

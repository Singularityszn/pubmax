import { describe, expect, it } from "vitest";

import {
  validateVenueSubmission,
  validateVenueSubmissionDecision,
  VENUE_SUBMISSION_FILE_ACCEPT,
  VENUE_SUBMISSION_FILE_KINDS,
  VENUE_SUBMISSION_FILE_TYPES,
  VENUE_SUBMISSION_MAX_PRICES,
  venueSubmissionFileKey,
  venueSubmissionFileKind,
} from "@/lib/venueSubmissions";

const OWNER = "a1111111-1111-4111-8111-111111111111";

function base(extra: Record<string, unknown> = {}) {
  return { name: "The Missing Crown", address: "1 Example Street, London", ...extra };
}

describe("validateVenueSubmission", () => {
  it("takes the owner from the caller and never from the body", () => {
    const result = validateVenueSubmission(OWNER, base({ ownerUserId: "someone-else", owner_user_id: "x" }));
    expect(result.ok && result.value.ownerUserId).toBe(OWNER);
  });

  it("strips markup and caps the free text", () => {
    const result = validateVenueSubmission(OWNER, base({ name: "<b>Crown</b>", note: "x".repeat(900) }));
    expect(result.ok && result.value.name).toBe("bCrown/b");
    expect(result.ok && result.value.note).toHaveLength(500);
  });

  it("keeps the submitted currency for review, including an Irish address without an Eircode", () => {
    const price = { drinkCategory: "beer", priceEur: "€6,20", measure: "pint" };
    for (const [postcode, saved] of [["d02n725", "D02 N725"], ["D6W X123", "D6W X123"], ["", ""]]) {
      const result = validateVenueSubmission(OWNER, base({ address: "Temple Bar, Dublin", postcode, prices: [price] }));
      expect(result.ok && result.value.postcode).toBe(saved);
      expect(result.ok && result.value.prices).toEqual([{ drinkCategory: "beer", drinkName: "", priceEur: 6.2, measure: "pint" }]);
    }
    const sterling = { drinkCategory: "beer", priceGbp: 6.2 };
    expect(validateVenueSubmission(OWNER, base({ postcode: "bt71jq", prices: [sterling] })))
      .toMatchObject({ ok: true, value: { postcode: "BT7 1JQ" } });
    expect(validateVenueSubmission(OWNER, base({ postcode: "D02 N725", prices: [sterling] }))).toMatchObject({ ok: false, field: "prices" });
    expect(validateVenueSubmission(OWNER, base({ postcode: "BT7 1JQ", prices: [price] }))).toMatchObject({ ok: false, field: "prices" });
    for (const prices of [[sterling, price], [{ ...price, priceGbp: 6.2 }], [{ ...price, priceEur: "£6.20" }]]) {
      expect(validateVenueSubmission(OWNER, base({ prices }))).toMatchObject({ ok: false, field: "prices" });
    }
  });

  it("holds a map position to Great Britain, both halves or neither", () => {
    expect(validateVenueSubmission(OWNER, base({ latitude: 51.5, longitude: -0.12 }))).toMatchObject({
      ok: true,
      value: { latitude: 51.5, longitude: -0.12 },
    });
    expect(validateVenueSubmission(OWNER, base({ latitude: 40.7, longitude: -74 }))).toMatchObject({ ok: false, field: "position" });
    expect(validateVenueSubmission(OWNER, base({ latitude: 51.5 }))).toMatchObject({ ok: false, field: "position" });
  });

  it("stores links as https only, adding the scheme a person leaves off", () => {
    expect(validateVenueSubmission(OWNER, base({ website: "crownpub.co.uk", menuUrl: "https://crownpub.co.uk/menu.pdf" })))
      .toMatchObject({ ok: true, value: { website: "https://crownpub.co.uk/", menuUrl: "https://crownpub.co.uk/menu.pdf" } });
    for (const bad of ["http://crownpub.co.uk", "javascript:alert(1)", "https://user:pass@crownpub.co.uk", "https://localhost"]) {
      expect(validateVenueSubmission(OWNER, base({ website: bad })), bad).toMatchObject({ ok: false, field: "website" });
    }
  });

  it("reads prices through the drink vocabulary and the community price envelope", () => {
    const result = validateVenueSubmission(OWNER, base({
      prices: [
        { drinkCategory: "beer", drinkName: "Camden Hells", priceGbp: "£5.20", measure: "pint" },
        { drinkCategory: "WINE", priceGbp: 7, measure: "nonsense" },
      ],
    }));
    expect(result.ok && result.value.prices).toEqual([
      { drinkCategory: "beer", drinkName: "Camden Hells", priceGbp: 5.2, measure: "pint" },
      { drinkCategory: "wine", drinkName: "", priceGbp: 7, measure: "pint" },
    ]);
    for (const price of [{ drinkCategory: "lager", priceGbp: 5 }, { drinkCategory: "beer", priceGbp: 0.5 }, { drinkCategory: "beer", priceGbp: 31 }, { drinkCategory: "beer" }]) {
      expect(validateVenueSubmission(OWNER, base({ prices: [price] })), JSON.stringify(price)).toMatchObject({ ok: false, field: "prices" });
    }
    const tooMany = Array.from({ length: VENUE_SUBMISSION_MAX_PRICES + 1 }, () => ({ drinkCategory: "beer", priceGbp: 5 }));
    expect(validateVenueSubmission(OWNER, base({ prices: tooMany }))).toMatchObject({ ok: false, field: "prices" });
    expect(validateVenueSubmission(OWNER, base({ prices: { beer: 5 } }))).toMatchObject({ ok: false, field: "prices" });
  });
});

describe("small readers", () => {
  it("names a file's kind from its declared type", () => {
    expect(venueSubmissionFileKind("image/png")).toBe("image");
    expect(venueSubmissionFileKind("image/jpeg")).toBe("image");
    expect(venueSubmissionFileKind("image/webp")).toBe("image");
    expect(venueSubmissionFileKind("image/heic")).toBeNull();
    expect(venueSubmissionFileKind("text/html")).toBeNull();
  });

  it("refuses a PDF until a PDF sanitiser exists (owner decision, 18 Oct 2026)", () => {
    expect(venueSubmissionFileKind("application/pdf")).toBeNull();
    expect(VENUE_SUBMISSION_FILE_KINDS).toEqual(["image"]);
    expect(VENUE_SUBMISSION_FILE_TYPES.has("application/pdf")).toBe(false);
    expect(VENUE_SUBMISSION_FILE_ACCEPT).not.toMatch(/pdf/i);
  });

  it("keys a file inside its owner's submission folder", () => {
    expect(venueSubmissionFileKey(OWNER, "sub", "f1", "image")).toBe(`venue-submissions/${OWNER}/sub/f1.jpg`);
  });
});

describe("validateVenueSubmissionDecision", () => {
  it("reads accept, decline and duplicate, and nothing else", () => {
    expect(validateVenueSubmissionDecision({ action: "accept", note: "Checked the street." })).toEqual({
      ok: true,
      value: { status: "accepted", note: "Checked the street." },
    });
    expect(validateVenueSubmissionDecision({ action: "decline" })).toEqual({ ok: true, value: { status: "declined", note: null } });
    expect(validateVenueSubmissionDecision({ action: "duplicate", duplicateOfVenueId: "venue-uk-n251829660" })).toEqual({
      ok: true,
      value: { status: "duplicate", duplicateOfVenueId: "venue-uk-n251829660", note: null },
    });
    expect(validateVenueSubmissionDecision({ action: "duplicate", duplicateOfVenueId: "The Crown" }).ok).toBe(false);
    expect(validateVenueSubmissionDecision({ action: "publish" }).ok).toBe(false);
  });
});

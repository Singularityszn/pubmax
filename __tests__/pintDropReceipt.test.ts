// A NEW PRICE COMES WITH THE BILL (captain 7 Sept 2026).
//
// "Whenever a person is submitting a new price, they have to take a picture of
// the bill. Let's keep that as the right way to go about it." The captain added
// the second half at 17:20: "the bill photo should be mandatory, along with the
// picture of the pint or something, just to make it more fun."
//
// So a price and its proof arrive together, and the pint photo stays the
// optional, cheerful one beside it. This file pins the rule where it is
// decided, and the words it is asked for in.
//
// The 4 Sep ruling stands: an ANONYMOUS drop with a receipt is still one
// account. The receipt is evidence about the price, never a second identity.

import { describe, expect, it } from "vitest";

import {
  isUncheckedPrice,
  priceEvidenceFor,
} from "@/lib/pintDropReceipt";

// Captain decision 9 (1 Nov 2026): a typed price without a receipt photo is
// accepted at the Pint Drop door, and is UNCHECKED until a second drinker
// agrees. The evidence is a closed set, and a write earns it from what arrived.
describe("what stands behind a price", () => {
  // Captain 5 Nov 2026: a photo attached is not a bill read. Every priced
  // write lands unchecked, and only a bill check that matched earns receipt
  // (lib/billCheck.ts, pinned in __tests__/billCheck.test.ts).
  it("lands every price unchecked, bill or not, and carries nothing on a drop with no price", () => {
    expect(priceEvidenceFor(4.5)).toBe("unchecked");
    expect(priceEvidenceFor(null)).toBeUndefined();
    expect(priceEvidenceFor(Number.NaN)).toBeUndefined();
  });

  it("calls only the explicit word unchecked; a row written before 0218 is not", () => {
    expect(isUncheckedPrice({ priceEvidence: "unchecked" })).toBe(true);
    expect(isUncheckedPrice({ priceEvidence: "receipt" })).toBe(false);
    expect(isUncheckedPrice({})).toBe(false);
    expect(isUncheckedPrice(null)).toBe(false);
  });
});

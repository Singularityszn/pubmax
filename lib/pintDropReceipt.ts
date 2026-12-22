import { PHOTO_PICK_MAX_BYTES, UPLOAD_PHOTO_MAX_BYTES, uploadPhotoSizeLabel } from "@/lib/uploadBodyLimit";

/** The three the upload path can strip, normalise and serve. */
const PHOTO_ACCEPT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** The `accept` attribute both composers hand their file input. */
export const PHOTO_ACCEPT = PHOTO_ACCEPT_TYPES.join(",");

export function hasPositivePrice(price: string | number): boolean {
  const amount = Number(price);
  return Number.isFinite(amount) && amount > 0;
}

export function readAwardedPricePoints(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Is this write a NEW PRICE, and therefore offered a bill?
 *
 * Takes what a form field or a JSON body actually holds, because every door
 * asks before the price has been parsed into a number.
 */
export function isPricedWrite(priceGbp: unknown): boolean {
  if (typeof priceGbp === "number") return Number.isFinite(priceGbp);
  if (typeof priceGbp !== "string") return false;
  return priceGbp.trim() !== "";
}

/**
 * WHAT STANDS BEHIND A PRICED DROP'S FIGURE. CLOSED, and mirrored by the
 * CHECK `pint_drops_price_evidence_known` (migration 0218).
 *
 *   receipt    the bill was read and it shows this price (the bill check
 *              answered `match`, captain 5 Nov 2026). Rows stamped before the
 *              bill check keep the word they were given.
 *   unchecked  nothing has shown this price yet: a typed price with no bill
 *              (captain decision 9, 1 Nov 2026), or a bill that is waiting to
 *              be read, could not be read or shows other prices. Shown on the
 *              pub's sheet, dated and named. ALONE it never marks the pin,
 *              paints a band, enters a cheapest map claim, and
 *              it never counts as a receipt.
 *
 * Absent on a drop that carries no price, and on every row written before
 * 0218. Those read exactly as they always have, because every priced row on
 * file then was written under the bill rule.
 */
export const PRICE_EVIDENCE = ["receipt", "unchecked"] as const;
export type PriceEvidence = (typeof PRICE_EVIDENCE)[number];

const PRICE_EVIDENCE_SET: ReadonlySet<string> = new Set(PRICE_EVIDENCE);

/** A stored or untrusted value narrowed to the closed set, or undefined. */
export function cleanPriceEvidence(value: unknown): PriceEvidence | undefined {
  return typeof value === "string" && PRICE_EVIDENCE_SET.has(value)
    ? (value as PriceEvidence)
    : undefined;
}

/**
 * THE EVIDENCE A WRITE LANDS WITH, asked by the store's create path. A priced
 * write is `unchecked` whatever came with it, and a body field cannot change
 * that: a photo attached is not a bill read. `receipt` is earned later, and
 * only after the bill check records a match.
 */
export function priceEvidenceFor(priceGbp: number | null | undefined): PriceEvidence | undefined {
  if (typeof priceGbp !== "number" || !Number.isFinite(priceGbp)) return undefined;
  return "unchecked";
}

/**
 * Is this drop's figure UNCHECKED? The one question every trust lane asks. A
 * row with no evidence recorded is not unchecked: it was written when the bill
 * was the price of entry.
 */
export function isUncheckedPrice(
  drop: { priceEvidence?: PriceEvidence | null } | null | undefined,
): boolean {
  return drop?.priceEvidence === "unchecked";
}

/**
 * Why this file cannot go, in the reader's words, or null.
 *
 * The size refusal quotes the wire's own figure rather than a number typed
 * beside a picker, so a file the platform would refuse with a bare 413 is
 * refused here in a sentence instead.
 */
export function photoRefusal(file: File, maxBytes: number = UPLOAD_PHOTO_MAX_BYTES): string | null {
  if (!(PHOTO_ACCEPT_TYPES as readonly string[]).includes(file.type)) {
    return "Photos must be JPEG, PNG, or WebP.";
  }
  if (file.size > maxBytes) {
    return `Each photo must be under ${uploadPhotoSizeLabel(maxBytes)}.`;
  }
  return null;
}

/** The same question when a person picks the photo. A heavy one is made smaller before the send (lib/attachPhotos.ts). */
export function chosenPhotoRefusal(file: File): string | null {
  return photoRefusal(file, PHOTO_PICK_MAX_BYTES);
}

export const OPTIONAL_BILL_LINE = "A photo of the bill is optional.";

/**
 * The ONE LINE the Pint Drop composer offers the bill in, now that it is
 * optional there (captain decision 9). It says what the bill buys, once, and
 * asks for nothing: with a bill that shows the price the pin marks the report
 * once the bill is read, without it the map waits for a second drinker. Copy
 * may claim the mark and never the colour (`CommunityPriceMapReach`,
 * lib/communityPrice.ts).
 */
export const RECEIPT_OPTIONAL_LINE =
  "A photo of the bill is optional. The map can mark your price once we read it.";

/**
 * What the composer's receipt adds after an UNCHECKED price lands, when the
 * second-reporter pass has nothing stronger to say. It sets the drinker's
 * expectation once, so a pin that does not change is not read as a fault.
 */
export const UNCHECKED_RECEIPT_LINE =
  "Price saved.";

/** The drop landed and its pint price did not reach the pub's record. Shown with a retry. */
export const PUB_PRICE_NOT_SAVED_LINE = "Your Pint Drop is saved, but we could not add its price to the pub.";

/**
 * The line the drinker reads after a price with a bill lands. The check runs
 * after the answer, so the receipt says what happens next rather than what has
 * happened. Copy may claim the mark and never the colour.
 */
export const BILL_READING_RECEIPT_LINE =
  "We're reading your bill. If it shows this price, the map marks it.";

/** What each price form says once the bill is in. */
export const BILL_READY_LINE = "Bill ready";

/** What the drop's own row calls the photo when it prints its thumbnail. */
export const RECEIPT_PHOTO_LABEL = "Receipt";

/** The optional second photo, offered right after the bill. One line, playful. */
export const PINT_PHOTO_FUN_LINE = "A photo of your pint, if you fancy.";

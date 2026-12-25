import { describe, expect, it, vi } from "vitest";

import { __resetPintDrops } from "@/lib/pintDrops";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";
import {
  buildPintReceipt,
  buildReceiptShareText,
  formatReceiptItem,
  receiptShareFromSavedDrop,
  type PintReceiptDrop,
} from "@/lib/pintReceipt";
import { shareReceipt } from "@/lib/pintShareAction";

const LOGGED = "2026-11-10T21:14:00.000Z";

const drop: PintReceiptDrop = {
  venueName: "The Sir Christopher Hatton",
  drink: "Guinness",
  measure: "pint",
  priceGbp: 4.7,
  createdAt: LOGGED,
  handle: "thirsty_ted",
  visibility: "public",
  priceEvidence: "unchecked",
};

describe("buildPintReceipt", () => {
  it("shows an anonymous drinker as the house label, never a made-up handle", () => {
    expect(buildPintReceipt({ ...drop, visibility: "anonymous" }).drinker).toBe(ANON_HANDLE_LABEL);
    // The public read already swapped the handle for the label.
    expect(buildPintReceipt({ ...drop, handle: ANON_HANDLE_LABEL }).drinker).toBe(ANON_HANDLE_LABEL);
  });

  it("carries only the drinker's paid price", () => {
    const receipt = buildPintReceipt(drop);
    expect(receipt.price).toBe("£4.70");
    expect(receipt).not.toHaveProperty("listed");
    expect(JSON.stringify(receipt).match(/£[\d.]+/g)).toEqual(["£4.70"]);
  });
});

describe("receiptShareFromSavedDrop", () => {
  const saved = {
    id: "drop-1",
    status: "visible",
    visibility: "public",
    venueId: "venue-hatton",
    drink: "Guinness",
    measure: "pint",
    priceGbp: 4.7,
    createdAt: LOGGED,
    handle: "thirsty_ted",
    priceEvidence: "unchecked",
  } as const;

  it.each([true, false, undefined, "true"])("carries only a public server badge to the saved receipt (%s)", (verifiedContributor) => {
    expect(receiptShareFromSavedDrop({ ...saved, verifiedContributor }, "The Hatton")?.verifiedContributor)
      .toBe(verifiedContributor === true ? true : undefined);
    expect(receiptShareFromSavedDrop({ ...saved, visibility: "anonymous", verifiedContributor }, "The Hatton"))
      .not.toHaveProperty("verifiedContributor");
  });

  it("offers nothing a stranger's link could not open", () => {
    expect(receiptShareFromSavedDrop({ ...saved, visibility: "friends" }, "x")).toBeNull();
    expect(receiptShareFromSavedDrop({ ...saved, visibility: "legacy" }, "x")).toBeNull();
    expect(receiptShareFromSavedDrop({ ...saved, status: "pending" }, "x")).toBeNull();
    expect(receiptShareFromSavedDrop({ ...saved, id: "" }, "x")).toBeNull();
  });
});

describe("formatReceiptItem", () => {
  it.each([
    ["pint", "Guinness", "", "Pint of Guinness"],
    ["half", "Guinness", "", "Half of Guinness"],
    ["175ml", "Merlot", "", "Merlot, 175 ml"],
    ["bottle", "Rioja", "", "Rioja, bottle"],
    ["single", "Gin", "", "Gin, single"],
    ["double", "Gin", "", "Gin, double"],
    ["other", "Lager", "Schooner", "Lager, Schooner"],
    ["pint", "", "", "A pint"],
    ["half", "", "", "A half"],
    ["125ml", "", "", "A 125 ml serve"],
    ["175ml", "", "", "A 175 ml serve"],
    ["250ml", "", "", "A 250 ml serve"],
    ["bottle", "", "", "A bottle"],
    ["single", "", "", "A single serve"],
    ["double", "", "", "A double serve"],
    ["other", "", "Schooner", "A Schooner serve"],
  ] as const)("preserves %s with drink '%s' and label '%s'", (measure, drink, measureLabel, expected) => {
    expect(formatReceiptItem(buildPintReceipt({ ...drop, measure, drink, measureLabel }))).toBe(expected);
  });
});

describe("buildReceiptShareText", () => {
  it("keeps a half's price attached to the half", () => {
    expect(buildReceiptShareText(buildPintReceipt({ ...drop, measure: "half", priceGbp: 2.35 }))).toBe(
      "Half of Guinness at The Sir Christopher Hatton, £2.35. A pint receipt on PUBMAXX.",
    );
  });
});

describe("shareReceipt", () => {
  const share = receiptShareFromSavedDrop(
    { id: "drop-1", status: "visible", visibility: "public", priceGbp: 4.7, drink: "Guinness", createdAt: LOGGED, handle: "ted" },
    "The Sir Christopher Hatton",
  )!;
  const origin = "https://pubmaxxing.com";

  it("opens the share sheet with the receipt link", async () => {
    const shareFn = vi.fn(async () => undefined);
    const track = vi.fn();
    const outcome = await shareReceipt(share, {
      origin,
      nav: { share: shareFn },
      shareNatively: async () => "unavailable",
      track,
    });
    expect(outcome).toBe("shared");
    expect(shareFn).toHaveBeenCalledWith({
      title: "My receipt from The Sir Christopher Hatton",
      text: "Pint of Guinness at The Sir Christopher Hatton, £4.70. My receipt on PUBMAXX.",
      url: "https://pubmaxxing.com/p/drop-1",
    });
    expect(track).toHaveBeenCalledWith("content_shared", { channel: "native", surface: "receipt" });
  });
});

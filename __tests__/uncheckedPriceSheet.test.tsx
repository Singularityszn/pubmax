import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  authedFetch: async () => new Response(JSON.stringify({ drops: {} }), { status: 200 }),
}));

import { SpillReceiptStep } from "@/components/map/composer/SpillReceiptStep";
import PintDropsList from "@/components/map/inspector/PintDropsList";
import {
  dropReceiptText,
  dropReceiptWait,
  type DropWithPhotos,
} from "@/components/map/usePintDrops";
import { BILL_READING_RECEIPT_LINE } from "@/lib/billCheck";
import {
  RECEIPT_OPTIONAL_LINE,
  UNCHECKED_RECEIPT_LINE,
} from "@/lib/pintDropReceipt";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";
import { uncheckedPriceLine } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";

const VENUE = { id: "venue-1vle947", name: "The Sir Christopher Hatton" } as Venue;

function drop(overrides: Partial<DropWithPhotos> = {}): DropWithPhotos {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    venueId: VENUE.id,
    handle: "sam",
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: "2026-10-30T20:00:00.000Z",
    pintPhotoUrl: null,
    venuePhotoUrl: null,
    receiptPhotoUrl: null,
    ...overrides,
  };
}

function renderList(drops: DropWithPhotos[]): string {
  return renderToStaticMarkup(
    createElement(PintDropsList, {
      venue: VENUE,
      drops,
      lastTrainDecision: null,
      reportDrop: async () => undefined,
      withSummaries: new Map(),
    }),
  );
}

describe("the pub's own drop list", () => {
  it.each(["unchecked", "receipt", undefined] as const)("preserves aging for %s prices and every serving", (priceEvidence) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    for (const measure of ["pint", "half"] as const) {
      for (const [createdAt, aging] of [["2026-10-01T12:00:00Z", true], ["2026-12-01T12:00:00Z", false]] as const) {
        const html = renderList([drop({ priceEvidence, measure, createdAt })]);
        expect(html).toContain("£4.50");
        expect(html.includes("priceBadge--aging")).toBe(aging);
        expect(html.includes('class="sr-only"> · may have changed')).toBe(false);
        expect(html).not.toContain(createdAt);
      }
    }
  });

  it.each(["unchecked", "receipt", undefined] as const)("keeps the %s price and author without evidence annotations", (priceEvidence) => {
    const html = renderList([drop({ priceEvidence })]);
    expect(html).not.toMatch(/Logged by|not checked|Price reported|2026-10-30|<time|provChip/);
    expect(html).toContain("sam");
    expect(html).toContain("£4.50");
  });

  it("gives an unchecked figure no band, and a billed one its band, as before", () => {
    const unchecked = renderList([drop({ priceEvidence: "unchecked" })]);
    expect(unchecked).not.toMatch(/priceBand-(cheap|average|expensive)/);
    const billed = renderList([drop({ priceEvidence: "receipt" })]);
    expect(billed).toMatch(/priceBand-(cheap|average|expensive)/);
    expect(billed).not.toContain("not checked");
    // A row written before 0218 states no evidence and reads as it always has.
    const legacy = renderList([drop()]);
    expect(legacy).toMatch(/priceBand-(cheap|average|expensive)/);
    expect(legacy).not.toContain("not checked");
  });

  it("names a withheld drinker the way every public surface does, never by a made-up handle", () => {
    expect(uncheckedPriceLine(ANON_HANDLE_LABEL)).toBe(`Logged by ${ANON_HANDLE_LABEL}, not checked`);
    expect(uncheckedPriceLine("")).toBe(`Logged by ${ANON_HANDLE_LABEL}, not checked`);
    expect(uncheckedPriceLine("@@sam")).toBe("Logged by @sam, not checked");
    const html = renderList([drop({ priceEvidence: "unchecked", handle: ANON_HANDLE_LABEL })]);
    expect(html).toContain(ANON_HANDLE_LABEL);
    expect(html).not.toContain("Logged by");
  });

  it("says nothing about checking on a note with no price", () => {
    const html = renderList([drop({ priceGbp: null, passedDownNote: "Old local." })]);
    expect(html).not.toContain("not checked");
  });
});

describe("the composer's receipt after a typed price lands", () => {
  it("says once why the pin is quiet, unless the pass has something stronger to say", () => {
    expect(dropReceiptText(false, { status: "awaiting_second_drinker" }, "4.50", "unchecked")).toBe(
      `Cheers. Your Pint Drop is live. ${UNCHECKED_RECEIPT_LINE}`,
    );
    // A price sent with its bill says the bill is being read (captain 5 Nov 2026).
    expect(dropReceiptText(false, { status: "awaiting_second_drinker" }, "4.50", "bill")).toBe(
      `Cheers. Your Pint Drop is live. ${BILL_READING_RECEIPT_LINE}`,
    );
    // Nothing waiting keeps the old receipt exactly.
    expect(dropReceiptText(false, { status: "awaiting_second_drinker" }, "4.50", null)).toBe(
      "Cheers. Your Pint Drop is live.",
    );
    // Two typed prices that agree: the mint's own sentence wins.
    const confirmed = dropReceiptText(
      false,
      {
        status: "confirmed",
        confirmation: {
          confirmationId: "c-1",
          confirmedAt: "2026-11-01T20:00:00.000Z",
          basis: "second_reporter",
        },
        dropIds: ["a", "b"],
      },
      "4.50",
      "unchecked",
    );
    expect(confirmed).toContain("Saved £4.50.");
    expect(confirmed).not.toContain(UNCHECKED_RECEIPT_LINE);
  });
});

describe("what the composer's receipt waits on", () => {
  it("reads a bill being read from the answer, and a typed price from the drop", () => {
    expect(dropReceiptWait({ drop: { priceEvidence: "unchecked" }, billCheck: "reading" })).toBe("bill");
    expect(dropReceiptWait({ drop: { priceEvidence: "unchecked" } })).toBe("unchecked");
    expect(dropReceiptWait({ drop: { priceEvidence: "receipt" } })).toBeNull();
    expect(dropReceiptWait({ drop: {} })).toBeNull();
  });
});

describe("the Pint Drop composer's bill step", () => {
  const props = {
    receiptPhoto: null,
    receiptInputRef: { current: null },
    pickPhoto: () => {},
    removePhoto: () => {},
  } as unknown as Parameters<typeof SpillReceiptStep>[0];

  it("offers the bill in one optional line, and never asks for it", () => {
    const html = renderToStaticMarkup(createElement(SpillReceiptStep, props));
    expect(html).toContain(RECEIPT_OPTIONAL_LINE);
    // Log it is the form's one primary; an optional photo may not look like it.
    expect(html).not.toMatch(/spillCameraBtn primary/);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  authedFetch: async () => new Response(JSON.stringify({ drops: {} }), { status: 200 }),
}));

import PintDropsList from "@/components/map/inspector/PintDropsList";
import {
  dropReceiptText,
  type DropWithPhotos,
} from "@/components/map/usePintDrops";
import { BILL_READING_RECEIPT_LINE } from "@/lib/pintDropReceipt";
import {
  UNCHECKED_RECEIPT_LINE,
} from "@/lib/pintDropReceipt";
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
  it.each(["unchecked", "receipt", undefined] as const)("prints %s prices plainly at every age and serving", (priceEvidence) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    for (const measure of ["pint", "half"] as const) {
      for (const createdAt of ["2026-10-01T12:00:00Z", "2026-12-01T12:00:00Z"]) {
        const html = renderList([drop({ priceEvidence, measure, createdAt })]);
        expect(html).toContain("£4.50");
        expect(html.includes('class="sr-only"> · may have changed')).toBe(false);
        expect(html).not.toContain(createdAt);
      }
    }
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

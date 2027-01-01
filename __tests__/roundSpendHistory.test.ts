import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RoundSpendHistory } from "@/app/rounds/[code]/RoundPageClient";
import {
  resolveRoundPromotionStatus,
  type RoundPromotionStatus,
  type RoundSpendDTO,
} from "@/lib/rounds";

function spend(promotionStatus: RoundPromotionStatus): RoundSpendDTO {
  return {
    id: `spend-${promotionStatus}`,
    clientRef: `ref-${promotionStatus}`,
    payerHandle: "ken",
    recordedByHandle: "ken",
    venueId: "venue-1",
    venueName: "The Ship",
    totalPence: 620,
    items: [
      {
        drinkName: "Guinness",
        drinkCategory: "beer",
        pricePence: 620,
        source: "round",
        promotionStatus,
        sharedServing: "Pint",
      },
    ],
    recordedAt: "2026-07-29T20:00:00.000Z",
  };
}

describe("Round spend history", () => {
  it("claims community-price status only for explicitly promoted lines", () => {
    const diary = renderToStaticMarkup(
      createElement(RoundSpendHistory, { spends: [spend("diary_only")] }),
    );
    expect(diary).toContain("not shared");
    expect(diary).not.toContain("stays provisional");

    const promoted = renderToStaticMarkup(
      createElement(RoundSpendHistory, { spends: [spend("promoted")] }),
    );
    expect(promoted).not.toContain("stays provisional");
    expect(promoted).not.toContain("not shared");
    expect(promoted).toContain("£6.20");
    expect(promoted).toContain("Pint");
    expect(promoted).not.toContain("Price reported");
    expect(promoted).toContain("Logged by");
  });

  it("keeps legacy promotion outcomes neutral", () => {
    const legacy = renderToStaticMarkup(
      createElement(RoundSpendHistory, {
        spends: [spend("legacy_unknown")],
      }),
    );

    expect(legacy).toContain("may be shared");
    expect(legacy).not.toContain("not shared");
    expect(legacy).not.toContain("stays provisional");
    expect(resolveRoundPromotionStatus("round", undefined)).toBe(
      "legacy_unknown",
    );
    expect(resolveRoundPromotionStatus("demo", undefined)).toBe("diary_only");
  });
});

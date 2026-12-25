import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    usePathname: () => "/near",
    useRouter: () => ({
      back: () => undefined,
      forward: () => undefined,
      refresh: () => undefined,
      push: () => undefined,
      replace: () => undefined,
      prefetch: () => Promise.resolve(),
    }),
  };
});

import TodayPintsCard from "@/app/today/TodayPintsCard";
import { formatObservedDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import { CENTRAL_PATCH } from "@/lib/nightPatches";

describe("locality and recency claims", () => {
  it("names central London without a price collection date", () => {
    const html = renderToStaticMarkup(
      createElement(TodayPintsCard, {
        index: {
          [CENTRAL_PATCH.id]: {
            patchId: CENTRAL_PATCH.id,
            areaName: "Piccadilly & Soho",
            rows: [{
              id: "test-pub",
              name: "The Test Arms",
              price: 4.8,
              priceLabel: "£4.80",
              mapHref: "/map?venue=test-pub",
              areaRelation: "inside" as const,
              // Last read in July: the card dates the pint by its own read.
              observedAt: "2026-07-03T11:15:56.000Z",
            }],
          },
        },
      }),
    );

    expect(html).toContain("Lowest prices in central London.");
    expect(html).not.toContain(formatObservedDate(PINT_DATASET_OBSERVED_AT));
    expect(html).not.toContain("Lowest prices near you today");
  });
});

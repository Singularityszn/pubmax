import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PintIndexArrival from "@/components/pintindex/PintIndexArrival";
import {
  evaluateRegistry,
  hasBreach,
  type FreshnessRegistry,
} from "@/lib/freshness";
import {
  formatObservedDate,
  PINT_DATASET_OBSERVED_AT,
  PINT_DATASET_STALENESS_BUDGET_DAYS,
} from "@/lib/dataFreshness";

const THIRTY_DAYS_MS = 30 * 86_400_000;

const ROOT = join(__dirname, "..");

describe("price freshness honesty (Grok W5.7)", () => {
  const registry = JSON.parse(
    readFileSync(join(ROOT, "data", "freshness_registry.json"), "utf8"),
  ) as FreshnessRegistry;

  it("keeps the release gate on a neglect ceiling, not the drinker-facing window", () => {
    // The registry budget answers "has nobody re-collected this bundle", so it
    // is deliberately looser than the price-authority window. Tying it to that
    // window would turn the CI freshness gate red the moment the bundle passed
    // 30 days, which for a hand-collected episodic feed is ordinary, not neglect.
    const gateBudgetMs =
      PINT_DATASET_STALENESS_BUDGET_DAYS * 24 * 60 * 60 * 1000;

    expect(gateBudgetMs).toBeGreaterThan(THIRTY_DAYS_MS);
    expect(
      registry.datasets.find((dataset) => dataset.id === "pint_prices")
        ?.stalenessBudgetHours,
    ).toBe(PINT_DATASET_STALENESS_BUDGET_DAYS * 24);
  });

  it("does not alarm the release gate while the bundle is inside its neglect ceiling", () => {
    const observedAt = PINT_DATASET_OBSERVED_AT.toISOString();
    const justPastPriceAuthority = new Date(
      PINT_DATASET_OBSERVED_AT.getTime() +
        THIRTY_DAYS_MS +
        60 * 60 * 1000,
    );
    const results = evaluateRegistry(
      registry,
      () => ({ observedAt, reason: null }),
      justPastPriceAuthority,
    );

    // Past the price-authority window it is named a SNAPSHOT, never "fresh":
    // the bundle describes its collection day. That is a naming change and not
    // a breach, so the release gate stays quiet.
    const justPast = results.find((row) => row.id === "pint_prices");
    expect(justPast?.status).toBe("snapshot");
    expect(hasBreach(results.filter((row) => row.id === "pint_prices"))).toBe(
      false,
    );

    const pastNeglectCeiling = new Date(
      PINT_DATASET_OBSERVED_AT.getTime() +
        PINT_DATASET_STALENESS_BUDGET_DAYS * 24 * 60 * 60 * 1000 +
        60 * 60 * 1000,
    );
    const neglected = evaluateRegistry(
      registry,
      () => ({ observedAt, reason: null }),
      pastNeglectCeiling,
    );

    expect(neglected.find((row) => row.id === "pint_prices")?.status).toBe(
      "stale",
    );
  });

  it("shows the area price without disclosing the dataset read date", () => {
    const html = renderToStaticMarkup(
      createElement(PintIndexArrival, {
        areas: [
          {
            slug: "camden",
            name: "Camden",
            pricedCount: 12,
            cheapestGbp: 4.5,
            cheapestVenueId: "venue-camden",
          },
        ],
        surface: "index",
      }),
    );

    expect(html).toContain("£4.50");
    expect(html).not.toContain(formatObservedDate(PINT_DATASET_OBSERVED_AT));
  });
});

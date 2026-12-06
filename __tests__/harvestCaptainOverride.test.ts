import { describe, expect, it } from "vitest";

import {
  HARVEST_SOURCES,
  isHarvestableDrinkUpdateUrl,
  isHarvestableOperatorUrl,
  isRefusedOnPermission,
} from "@/lib/harvest/sourcePolicy";
import {
  TAVILY_HARVEST_DEFAULT_EXTRACT_CAP,
  tavilyHarvestExtractCap,
} from "@/lib/paidSpendBudget";

describe("drink update source permission", () => {
  it("reads the Mitchells & Butlers menus the captain opened and keeps the unread brands refused", () => {
    const source = HARVEST_SOURCES.find((row) => row.id === "mitchells-butlers-menu-prices");
    expect(source && isRefusedOnPermission(source)).toBe(false);
    for (const page of [
      "https://www.nicholsonspubs.co.uk/restaurants/london/foo",
      "https://www.emberinns.co.uk/nationalsearch/london/the-harrow-hornchurch",
      "https://www.oneills.co.uk/national-search/london/ilford",
    ]) {
      expect(isHarvestableDrinkUpdateUrl(page), page).toBe(true);
    }
    expect(isHarvestableOperatorUrl("https://www.tobycarvery.co.uk/restaurants/london/foo")).toBe(false);
  });

  it("caps Tavily extract spend per harvest run", () => {
    expect(tavilyHarvestExtractCap({})).toBe(TAVILY_HARVEST_DEFAULT_EXTRACT_CAP);
    expect(tavilyHarvestExtractCap({ PUBMAX_PAID_SPEND_BUDGET_TAVILY: "50" })).toBe(50);
  });
});

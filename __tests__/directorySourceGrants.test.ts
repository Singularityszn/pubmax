import { describe, expect, it } from "vitest";
import {
  harvestSource, hasRecordedHarvestPermission, isHarvestableDrinkUpdateUrl, openDataSourceUrl,
} from "@/lib/harvest/sourcePolicy";

describe("public price listings authorised on 19 December", () => {
  it.each([
    ["pint-prices-com", ["/about-us", "/add-your-local", "/pub/street/name/reviews", "/news/1", "/pub/street/a%2Fb", "/pub/street/name?edit=1"]],
    ["spooners-uk", ["/", "/other/data.json", "/spooners/?venue=0", "/spooners/?venue=5&action=edit", "/spooners/data.json?venue=1"]],
    ["guinness-index-uk", ["/assets/other.js", "/assets/index-bad.js/secret", "/?submit=1"]],
  ] as const)("keeps unrelated pages outside the %s grant", (id, paths) => {
    const origin = harvestSource(id)!.url;
    for (const path of ["/login", "/admin", "/reviews", "/api/prices", ...paths]) {
      const url = new URL(path, origin).href;
      expect(() => openDataSourceUrl(id, url), path).toThrow();
      expect(hasRecordedHarvestPermission(url), path).toBe(false);
      expect(isHarvestableDrinkUpdateUrl(url), path).toBe(false);
    }
  });
});

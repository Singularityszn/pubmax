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

it("allows Pintchecker branch menus and refuses account, API and edited paths", () => {
  const origin = "https://pintchecker.co.uk";
  const id = "pintchecker-uk";
  for (const path of ["/", "/sitemap.xml", "/about", "/venue/534"]) {
    expect(openDataSourceUrl(id, path).href).toBe(origin + path);
    expect(hasRecordedHarvestPermission(origin + path)).toBe(true);
  }
  for (const path of ["/support", "/api/prices", "/venue/0", "/venue/534/edit", "/venue/534?add=true", "/login"]) {
    expect(() => openDataSourceUrl(id, path)).toThrow();
    expect(hasRecordedHarvestPermission(origin + path)).toBe(false);
    expect(isHarvestableDrinkUpdateUrl(origin + path)).toBe(false);
  }
});

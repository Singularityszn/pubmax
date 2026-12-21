import { describe, expect, it } from "vitest";
import {
  harvestSource, hasRecordedHarvestPermission, isHarvestableDrinkUpdateUrl, openDataSourceUrl,
} from "@/lib/harvest/sourcePolicy";

const pages = [
  ["pint-prices-com", "www.pint-prices.com", ["/", "/static/sitemap.xml", "/borough-results/City%20of%20London", "/pub/3%20High%20Street/The%20Bell"]],
  ["spooners-uk", "chneau.github.io", ["/spooners/", "/spooners/data.json", "/spooners/?venue=3"]],
  ["guinness-index-uk", "spoons.jackburgess.co.uk", ["/", "/assets/index-Hn3m0HjX.js"]],
] as const;

describe("public price listings authorised on 19 December", () => {
  it.each(pages)("binds %s to the approved public pages", (id, host, paths) => {
    expect(harvestSource(id)).toMatchObject({
      kind: "price-listing", firstParty: false,
      access: { allowed: true, checkedOn: "2026-12-19" },
      nonFirstPartyException: expect.stringContaining("commercial reuse"),
    });
    for (const path of paths) {
      const url = openDataSourceUrl(id, path);
      expect(url.href).toBe(`https://${host}${path}`);
      expect(hasRecordedHarvestPermission(url.href)).toBe(true);
      expect(isHarvestableDrinkUpdateUrl(url.href)).toBe(true);
      for (const origin of [`http://${host}`, `https://${host}.example`, `https://${host}:8443`]) {
        expect(() => openDataSourceUrl(id, origin + path)).toThrow();
      }
    }
  });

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

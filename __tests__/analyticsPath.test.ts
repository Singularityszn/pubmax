import { describe, expect, it } from "vitest";

import {
  analyticsPageviewSurfaceFromPath,
  analyticsReferrerFromUrl,
} from "@/lib/analyticsPath";
import { analyticsSurfaceFromPath } from "@/lib/analyticsSurface";

describe("analytics referrer boundary", () => {
  it("allows only query-free canonical Social surface names", () => {
    expect(analyticsSurfaceFromPath("/social?feed=nearby&area=camden")).toBe("/social");
    expect(analyticsPageviewSurfaceFromPath("/social?tab=discover")).toBe("/social");
  });

  it.each([
    [
      "https://pubmaxxing.com/u/private-handle?utm_source=secret#profile",
      "https://pubmaxxing.com/u/[handle]",
    ],
    [
      "https://pubmaxxing.com/rounds/secret-code?member=private",
      "https://pubmaxxing.com/rounds/[code]",
    ],
    [
      "https://pubmaxxing.com/map?ask=free-text#sheet",
      "https://pubmaxxing.com/map",
    ],
  ])("coarsens same-origin referrer %s", (referrer, expected) => {
    expect(analyticsReferrerFromUrl(referrer, "https://pubmaxxing.com/map")).toBe(expected);
  });

  it("groups station visits without disclosing the station or widening product events", () => {
    expect(analyticsPageviewSurfaceFromPath("/stations?from=private")).toBe("/stations");
    expect(analyticsSurfaceFromPath("/stations/southwark")).toBeNull();
  });

  it.each([
    ["/stations/southwark", "/stations/[slug]"],
    ["/stations/aldgate/drink/guinness", "/stations/[slug]/drink/[brand]"],
    ["/borough/barnet/drink/guinness", "/borough/[slug]/drink/[brand]"],
    ["/places/manchester", "/places/[city]"],
    ["/places/manchester/drink/guinness", "/places/[city]/drink/[brand]"],
    ["/routes/victorian-soho", "/routes/[slug]"],
    ["/pubs/venue-lds-102of38", "/pubs/[id]"],
    ["/drink/guinness", "/drink/[slug]"],
    ["/area/soho", "/area/[slug]"],
    ["/area/soho/drink/guinness", "/area/[slug]/drink/[brand]"],
    ["/guides", "/guides"],
  ])("keeps only the public page template for %s", (path, template) => {
    const origin = "https://pubmaxxing.com";
    expect(analyticsPageviewSurfaceFromPath(path)).toBe(template);
    expect(analyticsPageviewSurfaceFromPath(template)).toBe(template);
    expect(analyticsSurfaceFromPath(path)).toBeNull();
    expect(analyticsReferrerFromUrl(`${origin}${path}?q=private#sample`, origin)).toBe(origin + template);
    expect(analyticsPageviewSurfaceFromPath(`${path}/extra`)).toBeNull();
  });

  it("drops unrecognised same-origin paths", () => {
    expect(analyticsPageviewSurfaceFromPath("/account/delete")).toBeNull();
    expect(analyticsPageviewSurfaceFromPath("/places/unknown%2Fprivate/drink/guinness")).toBeNull();
    expect(
      analyticsReferrerFromUrl(
        "https://pubmaxxing.com/private/free-text?member=secret",
        "https://pubmaxxing.com/map",
      ),
    ).toBeNull();
  });

  it("reduces external referrers to origin", () => {
    expect(
      analyticsReferrerFromUrl(
        "https://search.example/private/path?ask=free-text#results",
        "https://pubmaxxing.com/map",
      ),
    ).toBe("https://search.example");
  });
});

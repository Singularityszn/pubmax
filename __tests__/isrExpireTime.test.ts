import { getCacheControlHeader } from "next/dist/server/lib/cache-control";
import { describe, expect, it } from "vitest";

// @ts-expect-error -- next.config.mjs has no declaration file.
import nextConfigModule from "@/next.config.mjs";

// SEO audit #2126, finding 3: Next's default expire is a year, so /today sent
// `s-maxage=300, stale-while-revalidate=31535700`. One global expireTime bounds
// it (captain, 30 Oct 2026). Next drops the stale part when revalidate is not
// below expire, so every ISR route keeps a window of its own. These pins are
// the header Next builds, not a promise about the age of what is served.

const header = (revalidate: number) =>
  getCacheControlHeader({ revalidate, expire: nextConfigModule("phase-production-server").expireTime });

describe("the ISR stale window", () => {
  it("gives a five-minute revalidation interval up to 60 stale minutes", () => {
    expect(header(300)).toBe("s-maxage=300, stale-while-revalidate=3600");
  });

  it("keeps a five-minute stale window for an hourly revalidation interval", () => {
    expect(header(3600)).toBe("s-maxage=3600, stale-while-revalidate=300");
  });
});

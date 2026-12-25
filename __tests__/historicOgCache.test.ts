import { describe, expect, it } from "vitest";

import Image from "@/app/historic/[slug]/opengraph-image";
import { loadHistoricPubs } from "@/lib/historic";
import { OG_DEPLOY_STABLE_CACHE_HEADERS } from "@/lib/ogBrand";

// The Historic Pubs plate is drawn only from the committed heritage dataset, so
// it cannot change before the next deploy and the edge may hold it for a year
// (lib/ogBrand.tsx, OG_DEPLOY_STABLE_CACHE_HEADERS). It used to send the hourly
// header every live card sends, so each crawler refetch re-rasterized it.

describe("the historic pub share card's cache", () => {
  it("sends the year-long header on a rendered plate", async () => {
    const [pub] = await loadHistoricPubs();
    expect(pub, "the committed heritage dataset has a pub").toBeDefined();
    const response = await Image({ params: Promise.resolve({ slug: pub!.slug }) });
    expect(response.headers.get("cache-control")).toBe(
      OG_DEPLOY_STABLE_CACHE_HEADERS["cache-control"],
    );
  });
});

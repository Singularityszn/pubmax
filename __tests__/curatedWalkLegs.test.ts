import { expect, it } from "vitest";

import { storedWalkLeg } from "@/lib/curatedWalkLegs.server";
import { publishedCrawlStops } from "@/lib/publishedCrawlStops.server";
import { stopPairs } from "@/lib/walkRoute";

// A pub that moves leaves its crawl without a line until `npm run build:crawl-legs` runs again.
it("holds a street path for every leg of every crawl we publish", async () => {
  const crawls = await publishedCrawlStops();
  expect(crawls.length).toBeGreaterThan(30);
  expect(crawls.filter(({ stops }) => stopPairs(stops).some(({ from, to }) => !storedWalkLeg(from, to))).map(({ id }) => id)).toEqual([]);
});

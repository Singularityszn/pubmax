"use client";

import { Button } from "@/components/ui/button";
import { discoveredCuratedCrawls } from "@/lib/curatedCrawlPromotion";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import "./mobilePlanEntry.css";

export function MobileWalkEntries({ crawls, onLoadCrawl }: {
  crawls: CuratedCrawl[];
  onLoadCrawl: (crawl: CuratedCrawl) => void;
}) {
  const walks = discoveredCuratedCrawls(crawls).filter((crawl) => crawl.walk);
  return <>
    {walks.map((crawl) => <div key={crawl.id} className="mobileWalkEntry">
      <p>{crawl.walk!.kicker}</p>
      <Button variant="secondary" aria-label={`Map ${crawl.name} with ${crawl.walk!.stops.length} stops`} onClick={() => onLoadCrawl(crawl)}><span>{crawl.name}</span><span>{crawl.walk!.stops.length} stops</span></Button>
    </div>)}
  </>;
}

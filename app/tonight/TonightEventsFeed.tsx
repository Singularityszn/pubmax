"use client";

import type { Route } from "next";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { useState } from "react";
import { curatedCrawlMapHref, curatedCrawlStopCount, type CuratedCrawl } from "@/lib/curatedCrawls";

type Filter = "all" | "classic" | "historic";

export default function TonightEventsFeed({ crawls }: { crawls: readonly CuratedCrawl[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const visible = crawls.filter((crawl) => filter === "all" ||
    (filter === "historic" ? crawl.crawlStyle === "heritage" : (crawl.crawlStyle === "balanced" && (!crawl.altStyle || crawl.altStyle === "pint")))).slice(0, 4);
  return (
    <section className="tonightSection" aria-labelledby="tonight-crawls-title">
      <h2 className="tonightSectionTitle" id="tonight-crawls-title">Curated London crawls</h2>
      <div className="tonightFilters" role="group" aria-label="Filter London crawls">
        {([ ["all", "All"], ["classic", "Classic"], ["historic", "Historic walks"] ] as const).map(([value, label]) => (
          <button key={value} type="button" className="tonightChip" data-active={filter === value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="tonightGoingLine">Nothing to show in this category yet. {filter !== "all" ? <button type="button" className="tonightChip" onClick={() => setFilter("all")}>Show all</button> : null}</p>
      ) : (
        <ul className="tonightGlassList">
          {visible.map((crawl) => (
            <li key={crawl.id} className="tonightGlassRow">
              <span className="tonightGlassArt" aria-hidden="true">{crawl.crawlStyle === "heritage" ? "🏛️" : "🍺"}</span>
              <div className="tonightGlassBody">
                <span className="tonightGlassMeta">{crawl.crawlStyle === "heritage" ? "Historic walk" : "Curated crawl"}</span>
                <h3 className="tonightGlassTitle"><Link<string> href={curatedCrawlMapHref(crawl)} prefetch={false}>{crawl.name}</Link></h3>
                <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {curatedCrawlStopCount(crawl)} {curatedCrawlStopCount(crawl) === 1 ? "stop" : "stops"}</p>
                {crawl.venueIds[0] ? <Link<string> className="tonightChip" href={`/map?sel=${encodeURIComponent(crawl.venueIds[0])}` as Route} prefetch={false}>Open on map</Link> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

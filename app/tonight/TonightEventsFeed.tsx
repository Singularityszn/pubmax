"use client";

import Link from "next/link";
import { MapPin } from "lucide-react";
import { useState } from "react";
import { curatedCrawlMapHref, curatedCrawlStopCount, type CuratedCrawl } from "@/lib/curatedCrawls";
import PlanArch from "./PlanArch";

type Filter = "all" | "trails" | "historic";

export default function TonightEventsFeed({ crawls }: { crawls: readonly CuratedCrawl[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const visible = crawls.filter((crawl) => filter === "all" ||
    (filter === "historic" ? crawl.crawlStyle === "heritage" : crawl.crawlStyle !== "heritage")).slice(0, 4);
  return (
    <section className="tonightCrawlFeed" aria-labelledby="tonight-crawls-title">
      <h3 className="tonightSectionTitle" id="tonight-crawls-title">Vibes and curated crawls</h3>
      <div className="tonightFilters" role="group" aria-label="Filter London crawls">
        {([ ["all", "All"], ["trails", "Vibes"], ["historic", "Historic walks"] ] as const).map(([value, label]) => (
          <button key={value} type="button" className="tonightChip" data-active={filter === value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="tonightGoingLine">Nothing to show in this category yet. {filter !== "all" ? <button type="button" className="tonightChip" onClick={() => setFilter("all")}>Show all</button> : null}</p>
      ) : (
        <ul className="tonightGlassList">
          {visible.map((crawl) => (
            <li key={crawl.id} className="tonightGlassRow">
              <PlanArch letter={crawl.name.trim().charAt(0).toLocaleUpperCase("en-GB") || "P"} />
              <div className="tonightGlassBody">
                <span className="tonightGlassMeta">{crawl.crawlStyle === "heritage" ? "Historic walk" : "Curated crawl"}</span>
                <h4 className="tonightGlassTitle"><Link<string> href={curatedCrawlMapHref(crawl)} prefetch={false}>{crawl.name}</Link></h4>
                <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {curatedCrawlStopCount(crawl)} {curatedCrawlStopCount(crawl) === 1 ? "stop" : "stops"}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

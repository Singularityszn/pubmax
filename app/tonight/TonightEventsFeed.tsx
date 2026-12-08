"use client";

import Link from "next/link";
import { Clock, MapPin } from "lucide-react";
import { useState } from "react";
import { curatedCrawlMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";
import { formatGbp } from "@/lib/formatGbp";
import { isHttpUrl, type WhatsOnRow } from "@/lib/whatsOn";
import TonightListingTimes from "./TonightListingTimes";

type Filter = "all" | "tonight" | "historic" | "crawls";

export default function TonightEventsFeed({ crawls, rows, now, cachedRows }: {
  crawls: readonly CuratedCrawl[];
  rows: readonly WhatsOnRow[];
  now?: number;
  cachedRows: ReadonlySet<WhatsOnRow>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const seenListings = new Set<string>();
  const listings = rows.filter((row) => {
    if (!row.startsAt && !row.startsDate) return false;
    const key = `${row.source.label}-${row.id}`;
    if (seenListings.has(key)) return false;
    seenListings.add(key);
    return true;
  });
  const visibleListings = filter === "all" || filter === "tonight" ? listings : [];
  const visibleCrawls = filter === "tonight" ? [] : crawls.filter((crawl) => filter !== "historic" || crawl.crawlStyle === "heritage");
  return (
    <section className="tonightSection" aria-labelledby="tonight-london-events-title">
      <h2 className="tonightSectionTitle" id="tonight-london-events-title">What’s on in London</h2>
      <div className="tonightFilters" role="group" aria-label="Filter London events">
        {([ ["all", "All"], ["tonight", "Tonight"], ["historic", "Historic walks"], ["crawls", "Curated crawls"] ] as const).map(([value, label]) => (
          <button key={value} type="button" className="tonightChip" data-active={filter === value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      {visibleListings.length + visibleCrawls.length === 0 ? <p className="tonightGoingLine">Nothing to show in this category yet.</p> : (
        <ul className="tonightGlassList">
          {visibleListings.map((row) => (
            <li key={`${row.source.label}-${row.id}`} className="tonightGlassRow">
              <span className="tonightGlassArt" aria-hidden="true">🎟️</span>
              <div className="tonightGlassBody">
                <span className="tonightGlassMeta">{row.placeName}</span>
                <h3 className="tonightGlassTitle">{isHttpUrl(row.source.url) ? <a href={row.source.url} target="_blank" rel="noopener noreferrer">{row.title}</a> : row.title}</h3>
                <p className="tonightGlassDetail"><Clock size={14} aria-hidden="true" /> {row.startsDate && !row.startsAt ? row.startsDate : <TonightListingTimes row={row} now={now} />}</p>
                <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {row.placeName}</p>
                {cachedRows.has(row) ? <p className="tonightGlassDetail">Cached listing. Check before you travel.</p> : null}
                {row.pintBefore ? <p className="tonightGlassDetail">Pint before: {row.pintBefore.name} · {formatGbp(row.pintBefore.priceGbp)}</p> : null}
              </div>
            </li>
          ))}
          {visibleCrawls.map((crawl) => (
            <li key={crawl.id} className="tonightGlassRow">
              <span className="tonightGlassArt" aria-hidden="true">{crawl.crawlStyle === "heritage" ? "🏛️" : "🍺"}</span>
              <div className="tonightGlassBody">
                <span className="tonightGlassMeta">{crawl.crawlStyle === "heritage" ? "Historic walk" : "Curated crawl"}</span>
                <h3 className="tonightGlassTitle"><Link<string> href={curatedCrawlMapHref(crawl)} prefetch={false}>{crawl.name}</Link></h3>
                <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {crawl.venueIds.length} {crawl.venueIds.length === 1 ? "pub" : "pubs"}</p>
                {crawl.venueIds[0] ? <Link<string> href={`/map?sel=${encodeURIComponent(crawl.venueIds[0])}` as import("next").Route} prefetch={false}>Open on map</Link> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import { curatedCrawlMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";

type FilterKey = "all" | "classic" | "historic";

function crawlStyleLabel(style: string): string {
  const labels: Record<string, string> = {
    heritage: "Heritage",
    writerTrail: "Writers' trail",
    classic: "Classic",
    cheap: "Value pints",
    riverside: "Riverside",
    cosy: "Cosy pubs",
  };
  return labels[style] ?? style.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export default function TonightEventsFeed({
  crawls,
}: {
  crawls: readonly CuratedCrawl[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  if (crawls.length === 0) return null;

  const visible = crawls.filter((crawl) => {
    if (filter === "all") return true;
    const isHistoric = crawl.crawlStyle === "heritage";
    return filter === "historic" ? isHistoric : !isHistoric;
  });

  return (
    <section className="tonightSection tonightLumaEvents" aria-labelledby="tonight-events-title">
      <div className="tonightLumaEvents__head">
        <h2 className="tonightSectionTitle" id="tonight-events-title">
          Curated London routes
        </h2>
        <Link href="/crawls" prefetch={false} className="tonightLumaEvents__all">
          All crawls →
        </Link>
      </div>

      <div className="tonightLumaEvents__tabs" role="group" aria-label="Filter London crawls">
        {(
          [
            { id: "all", label: "All" },
            { id: "classic", label: "Classic routes" },
            { id: "historic", label: "Historic walks" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={filter === tab.id}
            className={
              filter === tab.id
                ? "tonightLumaEvents__tab isSelected"
                : "tonightLumaEvents__tab"
            }
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="tonightGoingLine">
          No routes match this filter yet.{" "}
          <button type="button" className="tonightLumaEvents__reset" onClick={() => setFilter("all")}>
            Show all
          </button>
        </p>
      ) : (
        <ul className="tonightLumaEvents__list">
          {visible.slice(0, 4).map((crawl) => {
            const stopsCount = crawl.venueIds.length;
            const openHref = crawl.venueIds[0]
              ? (`/map?sel=${encodeURIComponent(crawl.venueIds[0])}` as Route)
              : ("/map" as Route);
            return (
              <li key={crawl.id} className="tonightLumaEvents__item">
                <article className="tonightLumaEvents__card">
                  <div className="tonightLumaEvents__cover">
                    <span className="tonightLumaEvents__stamp" aria-hidden="true">
                      {crawl.crawlStyle === "heritage" ? "🏛️" : crawl.crawlStyle === "writerTrail" ? "✒️" : "🍺"}
                    </span>
                    <h3 className="tonightLumaEvents__title">{crawl.name}</h3>
                  </div>
                  <div className="tonightLumaEvents__body">
                    <p className="tonightLumaEvents__kicker">
                      London · {crawlStyleLabel(crawl.crawlStyle)} · {stopsCount} {stopsCount === 1 ? "pub" : "pubs"}
                    </p>
                    <p className="tonightLumaEvents__blurb">{crawl.blurb}</p>
                    <div className="tonightLumaEvents__actions">
                      <Link<string> href={openHref} prefetch={false} className="tonightLumaEvents__action">
                        Open on map <span aria-hidden="true">→</span>
                      </Link>
                      <Link<string> href={curatedCrawlMapHref(crawl)} prefetch={false} className="tonightLumaEvents__action isPrimary">
                        Plan this crawl <span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

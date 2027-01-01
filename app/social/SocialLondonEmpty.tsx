import Link from "next/link";

import { useEffect, useState } from "react";

import PriceBadge from "@/components/PriceBadge";
import OpenTableCard from "@/components/social/OpenTableCard";

import type { FeaturedOpenTableResult } from "@/lib/featuredOpenTable.server";
import { formatGbp } from "@/lib/formatGbp";
import type { SocialAlternatives } from "@/lib/socialAlternatives";
import { joinableThisWeek, parseOpenCrawlListing } from "@/lib/openCrawl";

const UNAVAILABLE: SocialAlternatives = { crawls: [], prices: [], priceRead: "unavailable" };

export default function SocialLondonEmpty({
  alternatives = UNAVAILABLE,
  openTable,
  checkingAccount = false,
}: {
  alternatives?: SocialAlternatives;
  openTable?: FeaturedOpenTableResult;
  checkingAccount?: boolean;
}) {
  const [crawlRead, setCrawlRead] = useState<"loading" | "available" | "empty" | "preview" | "unavailable">("loading");
  useEffect(() => {
    if (checkingAccount) return;
    const controller = new AbortController();
    void fetch("/api/open-crawls", { signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as { status?: string; crawls?: unknown } : null)
      .then((body) => {
        if (controller.signal.aborted) return;
        if (body?.status === "preview") {
          setCrawlRead("preview");
          return;
        }
        if (body?.status !== "ready" || !Array.isArray(body.crawls)) {
          setCrawlRead("unavailable");
          return;
        }
        const crawls = body.crawls.map(parseOpenCrawlListing).filter((crawl) => crawl !== null);
        setCrawlRead(crawls.length !== body.crawls.length
          ? "unavailable"
          : joinableThisWeek(crawls, Date.now()).length > 0 ? "available" : "empty");
      }).catch(() => {
        if (!controller.signal.aborted) setCrawlRead("unavailable");
      });
    return () => controller.abort();
  }, [checkingAccount]);
  return (
    <div className="socialLondonEmpty">
      {crawlRead === "preview" ? null : openTable?.status === "upcoming" ? <OpenTableCard table={openTable.table} /> : (
        <section className="socialOpenTable" aria-labelledby="social-open-table">
          <h2 id="social-open-table">Crawls you can join</h2>
          {crawlRead === "empty" ? <p>No open crawls this week.</p> : null}
          {crawlRead === "unavailable" ? (
            <p className="socialAlternativeMeta">Couldn&apos;t load open crawls.</p>
          ) : null}
          {openTable?.status === "unavailable" ? (
            <p className="socialAlternativeMeta">Couldn&apos;t load this week&apos;s featured night.</p>
          ) : null}
          <Link className="socialOpenTableAction" prefetch={false} href="/crawls">See all crawls</Link>
        </section>
      )}
      <section aria-labelledby="social-empty-prices">
        <h2 id="social-empty-prices">Latest pint prices</h2>
        {alternatives.prices.length ? <ul className="socialAlternativeList">
          {alternatives.prices.map((price) => <li key={price.venueId}>
            <Link<string> prefetch={false} href={price.href}>{price.name}</Link>
            <span className="socialAlternativeMeta">
              {price.drink}{price.drink.trim().toLowerCase() === price.serving.trim().toLowerCase() ? null : `, ${price.serving}`}{" · "}
              <PriceBadge variant="current" band={null}>{formatGbp(price.priceGbp)}</PriceBadge>
            </span>

          </li>)}
        </ul> : <p className="socialAlternativeMeta">
          {alternatives.priceRead === "unavailable"
            ? "Couldn't load prices."
            : "No prices yet."}
        </p>}
        <Link className="socialAlternativeBrowse" prefetch={false} href="/pubs">Browse pubs and prices</Link>
      </section>
    </div>
  );
}

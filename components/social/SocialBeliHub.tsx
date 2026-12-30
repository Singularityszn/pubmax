import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowRight, MapPin } from "lucide-react";

import { PintPriceBadge } from "@/components/PriceBadge";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { curatedCrawlMapHref, formatCrawlStyleLabel, type CuratedCrawl } from "@/lib/curatedCrawls";
import { tonightCheapPintHref, type TonightCheapPint } from "@/lib/tonightCheapPints";

import "./socialBeliHub.css";

/** Public, read-only feed content shared by the Social shell. */
export default function SocialBeliHub({
  crawls,
  pints,
}: {
  crawls: readonly CuratedCrawl[];
  pints: readonly TonightCheapPint[];
}) {
  return (
    <div className="socialPublicPreview">
      <section className="socialFeedSection" aria-labelledby="social-london-pints">
        <div className="socialSectionHeading">
          <div>
            <h2 id="social-london-pints">London pints</h2>
            <p>Listed prices from London pubs</p>
          </div>
          <MapDoorLink>Open map <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" /></MapDoorLink>
        </div>
        {pints.length ? (
          <div className="socialBeliStream">
            {pints.slice(0, 6).map((pub, index) => (
              <article className="socialPubCard" key={pub.venueId}>
                <div className="socialPubCard__topline">
                  <span className="socialPubCard__rank">{String(index + 1).padStart(2, "0")}</span>
                  <span className="socialPubCard__place">{pub.borough || "London"}</span>
                  <PintPriceBadge priceGbp={pub.priceGbp} size="compact" />
                </div>
                <h3><Link<string> href={tonightCheapPintHref(pub)} prefetch={false}>{pub.name}</Link></h3>
                <p className="socialPubCard__detail">{pub.drinkLabel ?? "Listed pint"}</p>
              </article>
            ))}
          </div>
        ) : <p className="socialEmptyNote" role="status">No listed London pints are ready to show.</p>}
      </section>

      <section className="socialFeedSection" aria-labelledby="social-crawl-ideas">
        <div className="socialSectionHeading">
          <div>
            <h2 id="social-crawl-ideas">Crawl ideas</h2>
            <p>Routes built from London pubs</p>
          </div>
          <Link href="/crawls" prefetch={false}>All crawls <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" /></Link>
        </div>
        <div className="socialBeliStream">
          {crawls.slice(0, 4).map((crawl) => (
            <article key={crawl.id} className="socialCrawlCard">
              <header className="socialCrawlCard__head">
                <span className="socialCrawlCard__mark" aria-hidden="true"><MapPin size={ICON_SIZE.inline} /></span>
                <div>
                  <span className="socialCrawlCard__byline">Ready-made crawl</span>
                  <span className="socialCrawlCard__meta">London · {crawl.venueIds.length} pubs</span>
                </div>
                <span className="socialCrawlCard__style">{formatCrawlStyleLabel(crawl.crawlStyle)}</span>
              </header>
              <Link<string> href={curatedCrawlMapHref(crawl)} prefetch={false} className="socialCrawlCard__body">
                <h3>{crawl.name}</h3>
                <p>{crawl.blurb}</p>
              </Link>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

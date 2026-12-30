import Link from "next/link";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";

import PriceBadge from "@/components/PriceBadge";
import HandleAvatar from "@/components/profile/HandleAvatar";
import VerifiedContributorMark from "@/components/profile/VerifiedContributorMark";
import prefetchVenue from "@/lib/prefetchVenue";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/curatedCrawls";
import { dropAuthorLabel } from "@/lib/handleDisplay";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { formatPrice } from "@/lib/venues";
import type { TonightEntry } from "@/lib/leaderboard";
import "./tonightBoard.css";

// "Cheapest pints logged tonight" — a live, community-driven board of the
// cheapest Pint Drops reported in the trailing 24h (PRD §5.1). Purely
// presentational and prop-driven: the /discover page computes the entries from
// the community drops it already fetches and owns the data lifecycle. Each row
// is one venue's cheapest reported pint: the rank, the pub (linked into
// /map?sel=…), the stable £ price badge and the reporter's label. A row never
// carries the price's time. Prices are community-reported — labelled honestly, not authoritative.

type TonightBoardProps = {
  entries: TonightEntry[];
  caption?: string;
};


export default function TonightBoard({
  entries,
  caption = "Cheapest pints, lowest price first.",
}: TonightBoardProps) {
  if (entries.length === 0) {
    return (
      <p className="discoverEmpty" role="status">
        No pints logged in the last 24h.{" "}
        <Link<string> prefetch={false} href={cityAwareMapPath(DEFAULT_CITY_ID)}>Be the first tonight</Link>.
      </p>
    );
  }

  return (
    <ol className="tonightBoard" aria-label={caption}>
      {entries.map((entry) => {
        const href = venueMapUrl(entry.venueId);
        return (
          <li key={entry.venueId} className="tonightRow" data-reveal>
            <span className="tonightRank" aria-hidden="true">
              {entry.rank}
            </span>
            <span className="srOnly">Rank {entry.rank}</span>

            <span className="tonightMain">
              <Link<string> prefetch={false}
                href={href}
                className="tonightPub"
                onPointerEnter={() => prefetchVenue(entry.venueId)}
                onTouchStart={() => prefetchVenue(entry.venueId)}
              >
                {entry.venueName}
              </Link>
              <span className="tonightMeta">
                {entry.handle ? (
                  <span className="tonightHandleRow">
                    <span className="tonightAuthor">
                      <HandleAvatar
                        handle={entry.handle}
                        avatarUrl={entry.avatarUrl}
                        className="tonightAvatar"
                        imageClassName="tonightAvatar"
                        size={24}
                      />
                      <span className="tonightHandle">{dropAuthorLabel(entry.handle)}</span>
                    </span>
                    <VerifiedContributorMark visible={entry.verifiedContributor === true} />
                  </span>
                ) : (
                  <span className="tonightHandle tonightHandleAnon">anon</span>
                )}
              </span>
            </span>

            <PriceBadge
              variant="cheap"
              className="tonightPrice"
              band={priceBand(entry.priceGbp, priceBandAreaForVenue(entry.venueId))}
            >
              {formatPrice(entry.priceGbp)}
            </PriceBadge>
          </li>
        );
      })}
    </ol>
  );
}

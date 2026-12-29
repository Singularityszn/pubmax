import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { tryGetNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import type { SocialPostDTO } from "@/lib/socialPosts";

import "./socialPubTicket.css";

export type SocialPubTicketPost = Partial<Pick<SocialPostDTO, "venueId" | "venueName" | "venueProjected" | "pintPrice">> & {
  area: NightAreaSlug | null;
};

/** The pub a post is about, as the way to its page. Nothing when the reader may not see the pub. */
export default function SocialPubTicket({ post, onMedia = false }: { post: SocialPubTicketPost; onMedia?: boolean }) {
  if (!post.venueProjected || !post.venueId || !post.venueName) return null;
  const price = post.pintPrice;
  const area = tryGetNightArea(post.area);
  return (
    <Link<string>
      prefetch={false}
      href={`/pubs/${encodeURIComponent(post.venueId)}` as Route}
      className="socialPubTicket"
      data-on-media={onMedia || undefined}
    >
      <span className="socialPubTicket__text">
        <b>{post.venueName}</b>
        {area ? <small>{area.name}</small> : null}
      </span>
      {price ? (
        <PriceBadge size="compact" band={price.estimated || currencyForVenueId(post.venueId) === "EUR" ? null : priceBand(price.priceGbp, priceBandAreaForVenue(post.venueId))}>
          {formatMoney(price.priceGbp, currencyForVenueId(post.venueId))}
        </PriceBadge>
      ) : null}
      <span className="socialPubTicket__go" aria-hidden="true"><ArrowRight size={ICON_SIZE.inline} /></span>
    </Link>
  );
}

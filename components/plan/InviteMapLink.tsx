"use client";

import Link from "next/link";

import { trackEvent } from "@/lib/analytics";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

export type InviteMapLinkProps = {
  venueIds: string[];
  drink?: Parameters<typeof buildCrawlMapHref>[1];
};

/**
 * Guest handoff from the invite card to the map. One stop opens with `?sel=`;
 * two or more open the ordered crawl in build mode (`buildCrawlMapHref`).
 */
export default function InviteMapLink({ venueIds, drink }: InviteMapLinkProps) {
  const ids = venueIds
    .map((venueId) => venueId.trim())
    .filter((venueId) => venueId.length > 0 && !isVerifiedClosedVenue(venueId));
  if (ids.length === 0) return null;

  const href =
    ids.length >= 2
      ? buildCrawlMapHref(ids, drink) ?? venueMapUrl(ids[0]!)
      : venueMapUrl(ids[0]!);

  return (
    <Link<string>
      className="invite__mapLink"
      data-pressable
      href={href}
      onClick={() => trackEvent("invite_map_opened")}
    >
      Open these stops on the map
    </Link>
  );
}

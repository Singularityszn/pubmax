import Link from "next/link";
import { ChevronDown } from "lucide-react";

import PlacePhoto from "@/components/listing/PlacePhoto";
import type { PlacePhoto as PlacePhotoData } from "@/components/listing/placePhotoRules";
import { PintPriceBadge } from "@/components/PriceBadge";
import { RowList } from "@/components/ui/row-list";

import {
  hypedPubCredit,
  hypedPubMapHref,
  hypedPubsMapFirst,
  HYPED_PUB_UNMATCHED_LINE,
  HYPED_PUBS_TITLE,
  HYPED_PUBS_VISIBLE,
  type HypedPub,
} from "@/lib/hypedPubs";

import TonightHypedReasonFold from "./TonightHypedReasonFold";

export default function TonightHypedPubs({
  rows = [],
  selectableVenueIds,
  nested = false,
  photos,
}: {
  rows?: readonly HypedPub[];
  /** A recommended pub's own photograph, by venue id, resolved on the server. */
  photos?: Readonly<Record<string, PlacePhotoData>>;
  /** Eager-shard ids the map can open, or null when that index is unreadable. */
  selectableVenueIds?: ReadonlySet<string> | null;
  /**
   * Hosted inside a section that already has a heading (/today's picks), so
   * the list's own title steps down to the line under that heading rather
   * than stacking a second heading on the first.
   */
  nested?: boolean;
}) {
  if (rows.length === 0) return null;
  const ordered = hypedPubsMapFirst(rows, selectableVenueIds);
  const lead = ordered.slice(0, HYPED_PUBS_VISIBLE);
  const rest = ordered.slice(HYPED_PUBS_VISIBLE);

  return (
    <section className="tonightHyped tonightSection" aria-labelledby="tonight-hyped-title">
      {nested ? (
        <h3 className="tonightHypedTitle tonightHypedTitle--nested" id="tonight-hyped-title">
          {HYPED_PUBS_TITLE}
        </h3>
      ) : (
        <h2 className="tonightHypedTitle tonightSectionTitle" id="tonight-hyped-title">
          {HYPED_PUBS_TITLE}
        </h2>
      )}
      <div data-testid="tonight-hyped-list">
        <RowList className="tonightHypedList">
          {lead.map((row) => (
            <HypedRow
              key={rowKey(row)}
              row={row}
              selectableVenueIds={selectableVenueIds}
              photo={row.venueId ? photos?.[row.venueId] : undefined}
            />
          ))}
        </RowList>
        {rest.length > 0 ? (
          <details className="tonightHypedMore">
            <summary className="tonightHypedMoreToggle">
              <ChevronDown size={14} aria-hidden="true" className="tonightHypedMoreChevron" />
              {rest.length === 1 ? "One more pub" : `${rest.length} more pubs`}
            </summary>
            <RowList className="tonightHypedList">
              {rest.map((row) => (
                <HypedRow
                  key={rowKey(row)}
                  row={row}
                  selectableVenueIds={selectableVenueIds}
                  photo={row.venueId ? photos?.[row.venueId] : undefined}
                />
              ))}
            </RowList>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function rowKey(row: HypedPub): string {
  return row.venueId ?? `${row.name}-${row.area}`;
}

function HypedRow({
  row,
  selectableVenueIds,
  photo,
}: {
  row: HypedPub;
  selectableVenueIds?: ReadonlySet<string> | null;
  photo?: PlacePhotoData;
}) {
  const mapHref = hypedPubMapHref(row, selectableVenueIds);
  const credit = hypedPubCredit(row);
  const pint = row.listedPint;
  return (
    <li
      className={
        mapHref
          ? "rowListItem rowListItem--link tonightHypedRow"
          : "rowListItem tonightHypedRow"
      }
      data-testid="tonight-hyped-row"
    >
      <span className="rowListBody">
        {mapHref ? (
          <Link<string>
            prefetch={false}
            href={mapHref}
            className="rowListTitle rowListTitleLink tonightHypedName"
          >
            {row.name}
          </Link>
        ) : (
          <span className="rowListTitle tonightHypedName">{row.name}</span>
        )}
        <span className="rowListMeta tonightHypedArea">
          {row.area}
          {mapHref ? null : (
            <span className="tonightHypedUnmatched">
              {" · "}
              {HYPED_PUB_UNMATCHED_LINE}
            </span>
          )}
        </span>
        <TonightHypedReasonFold>
          <p className="tonightHypedWhy">
            {credit ? (
              <a href={credit.url} target="_blank" rel="noreferrer noopener">{row.whyLine}</a>
            ) : row.whyLine}
          </p>
          {photo ? (
            <PlacePhoto
              className="tonightHypedPhoto"
              photo={photo}
              sizes="(min-width: 1100px) 24rem, calc(100vw - 2rem)"
            />
          ) : null}
        </TonightHypedReasonFold>
      </span>
      {pint ? (
        // The same figure the cheapest-pints list and the pub's own card
        // read, banded, and never without the day it was listed.
        <span className="rowListTrailing tonightHypedPrice" data-testid="tonight-hyped-price">
          <span className="tonightHypedSr">Cheapest listed pint </span>
          <PintPriceBadge priceGbp={pint.priceGbp} venueId={row.venueId} />

        </span>
      ) : null}
    </li>
  );
}

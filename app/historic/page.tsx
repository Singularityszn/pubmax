import type { Metadata } from "next";
import { cache } from "react";

import { loadHistoricPubs } from "@/lib/historic";
import { indexPageMetadata } from "@/lib/infoPageMetadata";
import {
  allBoroughHeritageCounts,
  boroughHeritageForSlug,
} from "@/lib/boroughHeritage";
import { boroughFromSlug } from "@/lib/boroughs";
import {
  availableBoroughs,
  filterAndSortHistoric,
} from "@/lib/historicFilter";
import {
  historicIndexHref,
  paginateIndexRows,
  parseHistoricFilterQuery,
} from "@/lib/pageFilters";
import { loadGroupedVenues } from "@/lib/venueDataset";
import HistoricBoroughLinks, {
  type HistoricBoroughLink,
} from "@/components/seo/HistoricBoroughLinks";
import { PUB_PHOTOS } from "@/lib/landingImagery";
import HistoricPageClient, {
  type HistoricIndexSummary,
} from "./HistoricPageClient";

import "./historic.css";

// Flagship "Historic Pubs" discovery surface (not the map). A browsable,
// provenance-honest index of London's notable pubs — every era, grade, and
// hook on a card is lifted from a cited Wikipedia/Wikidata fact, never invented.
// This server shell loads the pre-built, read-only dataset and hands it to the
// client component that owns filtering, sorting, and interactivity. Below it,
// the server-rendered "Oldest pubs by borough" rail (Wave S3.4) cross-links each
// borough's cited heritage section so crawlers can walk the graph.
// The layout's template adds the brand to the document title; the share card
// is not templated, so it carries the brand itself.
const HISTORIC_TITLE = "London's historic pubs, cited from Wikipedia and Wikidata";
const HISTORIC_DESCRIPTION =
  "A browsable index of London's notable, historic pubs. Dates, listed-building grades, and one cited sentence each, sourced from Wikipedia and Wikidata. Filter by borough, jump straight onto the map.";

const readRegister = cache(loadHistoricPubs);

export async function generateMetadata({ searchParams }: HistoricPageProps): Promise<Metadata> {
  const filters = parseHistoricFilterQuery((await searchParams) ?? {});
  const page = filters.page > 1 && historicIndexHref(filters, 1) === "/historic"
    ? paginateIndexRows(await readRegister(), filters.page).page
    : 1;
  return indexPageMetadata("/historic", page, HISTORIC_TITLE, HISTORIC_DESCRIPTION);
}

// Build the "Oldest pubs in {borough}" rail (Wave S3.4). Only boroughs that
// (a) hold cited historic pubs AND (b) resolve to a real borough page in the
// pint dataset are linked, so no link ever 404s. Each row carries the borough's
// oldest cited pub + era — a real, sourced fact, never invented.
function buildBoroughLinks(
  historicPubs: Awaited<ReturnType<typeof loadHistoricPubs>>,
  venues: Awaited<ReturnType<typeof loadGroupedVenues>>,
): HistoricBoroughLink[] {
  return allBoroughHeritageCounts(historicPubs)
    .filter((row) => boroughFromSlug(row.slug, venues) !== null)
    .map((row) => {
      const heritage = boroughHeritageForSlug(row.slug, historicPubs);
      return {
        slug: row.slug,
        borough: row.borough,
        count: row.count,
        oldestName: heritage?.oldest?.name ?? null,
        oldestEra: heritage?.oldest?.era ?? null,
      };
    });
}

// The desktop side pane's figures: counted from the records on the page's own
// dataset, never estimated. The oldest is the first entry of the register's
// own "oldest first" order that states a date, so the pane and the list agree.
function buildSummary(
  pubs: Awaited<ReturnType<typeof loadHistoricPubs>>,
): HistoricIndexSummary {
  const oldestFirst = filterAndSortHistoric(pubs, {
    borough: null,
    listedOnly: false,
    hasDate: true,
    sort: "oldest",
  });
  const oldest = oldestFirst[0];
  // The pub the lead photograph shows: a pub we hold a photograph OF (rule 1
  // of lib/landingImagery.ts), preferring its fuller, dated record.
  const photographed = pubs.filter((pub) => pub.venueId && PUB_PHOTOS[pub.venueId]);
  const leadPub = photographed.find((pub) => pub.dateLabel) ?? photographed[0];
  return {
    total: pubs.length,
    boroughs: new Set(pubs.map((pub) => pub.borough).filter(Boolean)).size,
    listed: pubs.filter((pub) => pub.listed).length,
    oldest:
      oldest && oldest.dateLabel
        ? { name: oldest.name, slug: oldest.slug, dateLabel: oldest.dateLabel }
        : null,
    leadPub: leadPub
      ? {
          name: leadPub.name,
          slug: leadPub.slug,
          venueId: leadPub.venueId,
          dateLabel: leadPub.dateLabel ?? null,
          listed: leadPub.listed,
        }
      : null,
  };
}

type HistoricPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function HistoricPage({
  searchParams,
}: HistoricPageProps) {
  const [pubs, venues] = await Promise.all([
    readRegister(),
    loadGroupedVenues(),
  ]);
  const boroughs = availableBoroughs(pubs);
  const parsedFilters = parseHistoricFilterQuery((await searchParams) ?? {});
  const filters = {
    ...parsedFilters,
    borough:
      parsedFilters.borough && boroughs.includes(parsedFilters.borough)
        ? parsedFilters.borough
        : null,
  };
  const matching = filterAndSortHistoric(pubs, filters);
  const pageResult = paginateIndexRows(matching, filters.page);
  const resolvedFilters = { ...filters, page: pageResult.page };
  const boroughLinks = buildBoroughLinks(pubs, venues);
  return (
    <>
      <HistoricPageClient
        pubs={pageResult.rows}
        totalPubs={pubs.length}
        matchingPubs={matching.length}
        boroughs={boroughs}
        filters={resolvedFilters}
        page={pageResult.page}
        totalPages={pageResult.totalPages}
        summary={buildSummary(pubs)}
      />
      <HistoricBoroughLinks boroughs={boroughLinks} />
    </>
  );
}

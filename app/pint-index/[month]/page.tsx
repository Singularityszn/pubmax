import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SITE_ORGANIZATION_ID } from "@/lib/siteJsonLd";

import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import PintIndexEditions from "@/components/pintindex/PintIndexEditions";
import PintIndexLeagueTable from "@/components/pintindex/PintIndexLeagueTable";
import { buildLeagueTable, dearestFirst, formatPintIndexDate, indexSummary } from "@/lib/pintIndex";
import {
  pintIndexMonthLabel,
  pintIndexMonthTemporalCoverage,
  type ArchivedPintIndexSnapshot,
} from "@/lib/pintIndexArchive";
import { loadArchivedPintIndexMonth, loadPintIndexArchive } from "@/lib/pintIndexSnapshot.server";
import { formatPrice } from "@/lib/venues";
import PintIndexScreen from "../PintIndexScreen";

import "@/components/listing/listing.css";
import "../pint-index.css";

// One dated edition of the public London Pint Index: /pint-index/2026-06.
//
// The live page moves as evidence lands, which is right for a reader and fatal
// for a citation. This page is the other half: a closed month, frozen the day
// it was published, reading ONLY its own file. Nothing that happens to the live
// index afterwards can change a figure here. If one of these figures turns out
// to be wrong, the fix is a correction the reader can see, listed below with
// its date, not a quiet edit (lib/pintIndexArchive.ts owns those rules).

const SITE_URL = "https://pubmaxxing.com";

type EditionPageProps = { params: Promise<{ month: string }> };

function venueCount(count: number) {
  return `${count} ${count === 1 ? "venue" : "venues"}`;
}

function editionDescription(label: string, summary: ReturnType<typeof indexSummary>) {
  if (summary.averageGbp === null) return `No London pint prices met the publication rules in ${label}.`;
  const boroughs = summary.boroughCount === 1 ? "1 London borough" : `${summary.boroughCount} London boroughs`;
  return `In ${label}, a pint averaged ${formatPrice(summary.averageGbp)} across ${venueCount(summary.pubCount)} in ${boroughs}.`;
}

// No generateStaticParams. The root layout reads headers() for the CSP nonce, so
// this page renders per request. An empty params list marks the route static,
// and then every month fails its render with a 500 instead of a 404.

export async function generateMetadata({ params }: EditionPageProps): Promise<Metadata> {
  const { month } = await params;
  const edition = await loadArchivedPintIndexMonth(month);
  if (!edition) return { title: "Edition not found" };
  const label = pintIndexMonthLabel(month);
  const title = `The London Pint Index: ${label}`;
  const description = editionDescription(label, indexSummary(buildLeagueTable(edition)));
  return {
    title,
    description,
    alternates: { canonical: `/pint-index/${month}` },
    openGraph: { title, description, type: "article", url: `/pint-index/${month}` },
    twitter: { card: "summary_large_image", title, description },
  };
}

function datasetJsonLd(edition: ArchivedPintIndexSnapshot, description: string) {
  // An edition that published no rows has nothing to download, so it advertises
  // no distribution rather than a file that holds only the header row.
  const { month, revision, publishedAt } = edition.archive;
  const label = pintIndexMonthLabel(month);
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${SITE_URL}/pint-index/${month}#dataset`,
    name: `The London Pint Index, ${label}`,
    description,
    url: `${SITE_URL}/pint-index/${month}`,
    identifier: edition.snapshotId,
    version: String(revision),
    creator: { "@id": SITE_ORGANIZATION_ID },
    isAccessibleForFree: true,
    datePublished: publishedAt,
    dateModified: publishedAt,
    temporalCoverage: pintIndexMonthTemporalCoverage(month),
    spatialCoverage: { "@type": "Place", name: "London, United Kingdom" },
    measurementTechnique: "Pint prices assigned to London boroughs from map boundaries.",
    variableMeasured: "Pint price in GBP, grouped by London borough",
    isBasedOn: `${SITE_URL}/pint-index`,
    ...(edition.observations.length > 0
      ? {
          distribution: [{
            "@type": "DataDownload",
            encodingFormat: "text/csv",
            contentUrl: `${SITE_URL}/pint-index/${month}/data.csv`,
          }],
        }
      : {}),
  };
}

export default async function PintIndexEditionPage({ params }: EditionPageProps) {
  const { month } = await params;
  const edition = await loadArchivedPintIndexMonth(month);
  if (!edition) notFound();

  const editions = await loadPintIndexArchive();
  const rows = buildLeagueTable(edition);
  const summary = indexSummary(rows);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const label = pintIndexMonthLabel(month);
  const description = editionDescription(label, summary);
  const jsonLd = datasetJsonLd(edition, description);
  const { corrections, revision, publishedAt } = edition.archive;

  return (
    <main id="main" className="pintIndexPage listingShell">
      <JsonLd data={jsonLd} nonce={nonce} />
      <SiteNav />

      <PintIndexScreen
        title={`London pint prices, ${label}`}
        lede={`${description} Frozen on ${formatPintIndexDate(publishedAt)}.`}
        csvHref={rows.length > 0 ? `/pint-index/${month}/data.csv` : undefined}
      >
        {summary.averageGbp !== null ? (
          <dl className="pintIndexStats">
            <div className="pintIndexStat"><dt>Average pint</dt><dd>{formatPrice(summary.averageGbp)}</dd></div>
            {summary.cheapestBorough && (
              <div className="pintIndexStat">
                <dt>Lowest average</dt>
                <dd>{formatPrice(summary.cheapestBorough.averageGbp)}
                  <small>{summary.cheapestBorough.name}<br />{venueCount(summary.cheapestBorough.pubCount)}</small>
                </dd>
              </div>
            )}
            {summary.dearestBorough && (
              <div className="pintIndexStat">
                <dt>Highest average</dt>
                <dd>{formatPrice(summary.dearestBorough.averageGbp)}
                  <small>{summary.dearestBorough.name}<br />{venueCount(summary.dearestBorough.pubCount)}</small>
                </dd>
              </div>
            )}
            <div className="pintIndexStat"><dt>Venues</dt><dd>{summary.pubCount}</dd></div>
          </dl>
        ) : null}

        {corrections.length > 0 ? (
          <section className="pintIndexSection" aria-labelledby="correctionsHeading">
            <h2 id="correctionsHeading" className="pintIndexSectionTitle">Corrections</h2>
            <p className="pintIndexSectionDek">
              This edition has been corrected {corrections.length === 1 ? "once" : `${corrections.length} times`}.
              You are reading revision {revision}. Nothing was quietly swapped. Each
              change is dated and named here.
            </p>
            <ol className="pintIndexProse">
              {corrections.map((correction) => (
                <li key={correction.previousObservationsSha256}>
                  <p>
                    <strong>{formatPintIndexDate(correction.issuedAt)}.</strong>{" "}
                    {correction.note}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {summary.averageGbp !== null && (
          <section className="pintIndexSection" id="citation" aria-labelledby="citationHeading">
            <h2 id="citationHeading" className="pintIndexSectionTitle">Cite this edition</h2>
            <p className="pintIndexSectionDek">
              PUBMAXX. <cite>London Pint Index, {label}</cite>, revision {revision}.
              {" "}{description}{" "}
              <a className="listingLink" href={jsonLd.url}>{jsonLd.url}</a>
            </p>
          </section>
        )}

        <section className="pintIndexSection" aria-labelledby="leagueHeading">
          <h2 id="leagueHeading" className="pintIndexSectionTitle">Borough league table</h2>
          {rows.length === 0 ? (
            <p className="pintIndexNote">
              <strong>No prices in {label}.</strong>
            </p>
          ) : (
            <>
              <p className="pintIndexSectionDek">
                We took the last recorded price for a pint of beer at each venue that month.
                If several prices shared the same date and time, we took the cheapest. We left out estimates.
                Some boroughs have just a handful of prices.
              </p>
              <PintIndexLeagueTable
                rows={rows}
                countLabel="Venues"
                caption={`London boroughs ranked by average pint price, ${label}`}
              />
            </>
          )}
          {rows.length > 0 ? (
            <a className="pintIndexDownload" href={`/pint-index/${month}/data.csv`} download>
              Download {label} (CSV)
            </a>
          ) : null}
        </section>

        {/* The expensive end of this month, frozen with the rest of it. The live
            index's national block deliberately does NOT appear here: those
            figures move, and an edition that promises its numbers stay put may
            not carry one that does not. */}
        {summary.dearestPint ? (
          <section className="pintIndexSection" id="dearest" aria-labelledby="dearestHeading">
            <h2 id="dearestHeading" className="pintIndexSectionTitle">The dearest end</h2>
            <p className="pintIndexSectionDek">
              Here’s the highest price in each borough from the same sample.
              The dearest pint came to{" "}
              {formatPrice(summary.dearestPint.maxGbp)} at{" "}
              {summary.dearestPint.maxPubName}, {summary.dearestPint.name}.
            </p>
            <PintIndexLeagueTable
              rows={dearestFirst(rows)}
              countLabel="Venues"
              caption={`London boroughs ranked by their dearest pint price, ${label}`}
              highlight="dearest"
            />
          </section>
        ) : null}

        <section className="pintIndexSection" aria-labelledby="editionsHeading">
          <h2 id="editionsHeading" className="pintIndexSectionTitle">Every dated edition</h2>
          <p className="pintIndexSectionDek">
            These figures stay put. If we make a correction, we list it here with the date.
          </p>
          <PintIndexEditions editions={editions} current={month} />
        </section>

        <p className="pintIndexFootnote">
          <Link href="/pint-index" className="listingLink">See the live index</Link>
        </p>
      </PintIndexScreen>
    </main>
  );
}

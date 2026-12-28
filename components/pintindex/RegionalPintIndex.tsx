import "@/components/embed-pint-badge.css";
import { BRAND_NAME } from "@/lib/brandNaming";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatPence } from "@/lib/formatGbp";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import type { RegionalPints } from "@/lib/regionalPubPints.server";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { median } from "@/lib/zones";

const MIN_PUBS = PRICED_LANDING_PUBLICATION_FLOORS.area;
const INDEX = `${PRODUCTION_SITE_ORIGIN}/pint-index`;

function day(value: string) {
  return <time dateTime={value}>{formatObservedDate(new Date(value))}</time>;
}

export default function RegionalPintIndex({ regions }: { regions: readonly RegionalPints[] }) {
  const rows = regions.flatMap(({ city, displayName, pubs }) => {
    if (pubs.length < MIN_PUBS) return [];
    const last = pubs[0]?.observedOn;
    const first = pubs.at(-1)?.observedOn;
    const middle = median(pubs.map(({ priceGbp }) => Math.round(priceGbp * 100)));
    if (!first || !last || middle === null) return [];
    const id = `regional-pints-${city}`;
    return [{ id, source: `${INDEX}#${id}`, area: displayName, count: pubs.length, pence: Math.round(middle), first, last }];
  }).sort((a, b) => a.area.localeCompare(b.area, "en-GB"));
  if (!rows.length) return null;

  const csv = [
    "map_area,tracked_pubs,median_featured_pint_gbp,first_observed,last_observed,source",
    ...rows.map(({ area, count, pence, first, last, source }) =>
      [area, count, (pence / 100).toFixed(2), first, last, source].join(","),
    ),
  ].join("\r\n") + "\r\n";

  return (
    <section id="regional-pints" className="pintIndexSection" aria-labelledby="regional-heading">
      <h2 id="regional-heading" className="listingSectionTitle">Regional Pint Index</h2>
      <p className="listingSectionDek">
        What did a pint cost outside London? We took one listed pint per pub, the one on its pub page.
        Each area needs at least {MIN_PUBS} pubs with a price recorded in the last 30 days.
      </p>
      <p className="listingSectionDek">
        The median is the middle price, rounded to the nearest penny. Drinks vary by pub.
        These samples cover the city and nearby places. They exclude estimates and can change as new prices come in.
      </p>
      <table className="pintIndexTable regionalIndex">
        <caption className="srOnly">Median listed pint price by map area, sample size and observation dates</caption>
        <thead>
          <tr>
            <th scope="col">Area and dates</th>
            <th scope="col" className="pintIndexNum">Pubs</th>
            <th scope="col" className="pintIndexNum">Median</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, area, count, pence, first, last }) => (
            <tr key={id} id={id}>
              <th scope="row">
                <strong>{area}</strong>
                <small>{day(first)}{first !== last && <> to {day(last)}</>}</small>
              </th>
              <td className="pintIndexNum">{count}</td>
              <td className="pintIndexNum pintIndexRanked">{formatPence(pence)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <a className="pintIndexDownload" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download="regional-pint-index.csv">
        Download regional figures (CSV)
      </a>
      <details className="embedPintBadge">
        <summary>Cite a regional pint price</summary>
        <p>Copy a citation with its sample and dates. Save the CSV too, as the figures change.</p>
        {rows.map(({ area, count, pence, first, last, source }) => {
          const start = formatObservedDate(new Date(first));
          const period = first === last ? start : `${start} to ${formatObservedDate(new Date(last))}`;
          const citation = `${BRAND_NAME} Regional Pint Index, ${period}. The median listed pint price across ${count} pubs in and around ${area} was ${formatPence(pence)} (one pint per pub). ${source}`;
          return (
            <details key={source}>
              <summary>{area}</summary>
              <textarea aria-label={`Citation for ${area}`} readOnly value={citation} rows={8} />
            </details>
          );
        })}
      </details>
    </section>
  );
}

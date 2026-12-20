import type { Route } from "next";
import Link from "next/link";
import Pagination from "@/components/listing/Pagination";
import SpoonsValueFilters from "./SpoonsValueFilters";
import { formatPence } from "@/lib/formatGbp";

import {
  applySpoonsValueCut,
  formatUnitsLabel,
  formatRoundLine,
  spoonsValueMapHref,
  type SpoonsValueCut,
  type SpoonsValueCutId,
  type SpoonsValueTableRow,
} from "@/lib/spoonsValue";

function RoundCosts({ row }: { row: SpoonsValueTableRow }) {
  return (
    <details className="spoonsRoundDetails">
      <summary>Round costs</summary>
      <>
          <ul>
            {row.lines.map((line, index) => (
              <li key={index}>
                <span>{formatRoundLine(line)}</span>
                <span>{formatPence(line.linePricePence)} total · {formatUnitsLabel(line.lineMilliunits)}</span>
                {line.bundleLabel ? <span>{line.bundleLabel}</span> : null}
              </li>
            ))}
          </ul>
          <p>Round total {formatPence(row.pence)} · {formatUnitsLabel(row.milliunits)}</p>

      </>
    </details>
  );
}

const SPOONS_PAGE_SIZE = 24;

function spoonsPageHref(cut: SpoonsValueCutId, query: string, page: number): Route {
  const params = new URLSearchParams();
  if (cut !== "all") params.set("cut", cut);
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return `/spoons-value${search ? `?${search}` : ""}#spoons-ranking` as Route;
}

/**
 * The ranking itself.
 *
 * A CUT NARROWS, IT NEVER RE-RANKS. Every row keeps the rank it holds in the
 * whole country, so a reader who filters to Wales sees where those pubs sit
 * nationally rather than a fresh 1 to 47 that means something else.
 *
 * The table scrolls inside its own box on a phone rather than the page
 * scrolling sideways, and every pub the map could place is a link into it.
 *
 * UNITS ARE NOT A PRICE. The figure at the row's end is set as a plain figure
 * in the data face, not in a price band's chip: a green "15.7 units" read as a
 * cheap pint (taste plan, 18 Oct 2026). The map's Spoons lens still colours
 * its pins by the modal round; that is a map key, and it says so.
 *
 * The server sends one page of rows, so a phone never receives all of them.
 */
export default function SpoonsValueTable({
  rows,
  cuts,
  cut = "all",
  query = "",
  page = 1,
}: {
  rows: readonly SpoonsValueTableRow[];
  cuts: readonly SpoonsValueCut[];
  cut?: SpoonsValueCutId;
  query?: string;
  page?: number;
}) {
  const needle = query.trim().toLocaleLowerCase("en-GB");
  const shown = applySpoonsValueCut(rows, cut).filter((row) =>
    [row.name, row.town, row.county, row.postcode].join(" ").toLocaleLowerCase("en-GB").includes(needle),
  );
  const totalPages = Math.max(1, Math.ceil(shown.length / SPOONS_PAGE_SIZE));
  const current = Math.min(Math.max(1, Math.trunc(page)), totalPages);
  const offset = (current - 1) * SPOONS_PAGE_SIZE;
  const pageRows = shown.slice(offset, offset + SPOONS_PAGE_SIZE);
  const range = pageRows.length < shown.length ? `${offset + 1} to ${offset + pageRows.length}` : `${shown.length}`;

  return (
    <>
      <SpoonsValueFilters cuts={cuts} cut={cut} query={query} />

      <div className="spoonsTableScroll" id="spoons-ranking">
        <table className="spoonsTable">
          <caption className="spoonsTableCaption" aria-live="polite">
            {`Showing ${range} of ${shown.length} matching pubs. Rank is national, so it does not change when you narrow the list.`}
          </caption>
          <thead>
            {/* THREE COLUMNS AT EVERY WIDTH. A fourth for the round did not fit
                a 390px screen: it clipped to one word a line and pushed the
                answer behind a sideways scroll. The round belongs with the pub
                it is poured in, so it sits in that cell and the table reads the
                same on a phone and a desktop, wider. */}
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Pub and the round</th>
              <th scope="col">Units for £10</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={3}>
                <p>No pubs match this search.</p>
                <a href="/spoons-value" className="spoonsTableCut">Show all pubs</a>
              </td></tr>
            ) : null}
            {pageRows.map((row) => {
              const href = spoonsValueMapHref(row);
              return (
                <tr key={row.id}>
                  <td className="spoonsTableRank">{row.rank}</td>
                  {/* The cell stays a table cell; the lines inside it stack in a
                      block of their own. A grid on the cell itself took it out
                      of the row, so the row's hairline stopped short of the
                      rank column. */}
                  <th scope="row" className="spoonsTablePub">
                    <span className="spoonsTablePubLines">
                      {href ? (
                        <Link<string> href={href} prefetch={false}>
                          {row.name}
                        </Link>
                      ) : (
                        <span>{row.name}</span>
                      )}
                      <span className="spoonsTableWhere">
                        {[row.town, row.county].filter(Boolean).join(", ")}
                      </span>
                      <span className="spoonsTableRound">
                        {`${row.round}, `}
                        <span className="spoonsTableCost">{formatPence(row.pence)}</span>
                      </span>
                    </span>
                    <RoundCosts row={row} />
                  </th>
                  <td className="spoonsTableUnits">
                    <span className="spoonsTableUnitsFigure">
                      {formatUnitsLabel(row.milliunits)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="spoonsTablePages">
        <Pagination page={current} totalPages={totalPages} label="Spoons ranking pages"
          hrefForPage={(target) => spoonsPageHref(cut, query.trim(), target)} />
      </div>
    </>
  );
}

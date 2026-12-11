import type { ReactElement } from "react";

import type { VenuePriceEvidence } from "@/lib/venuePriceEvidence";

import { formatPrice } from "@/lib/venues";
import {
  factBlockSentences,
  hasFactData,
  type PintFactStats,
} from "@/lib/pintFacts";

function PintReceipt({ evidence }: { evidence: VenuePriceEvidence | null }) {
  if (!evidence) return null;
  return <div className="factStatEvidence">
    <p>{evidence.drinkLabel ?? "Pint name unavailable"}{evidence.servingSize ? ` · ${evidence.servingSize}` : ""}</p>

  </div>;
}

// Server-rendered fact block (Wave S3.1): extractable prose + a small stat table
// derived entirely from the area's tracked pint prices. Renders NOTHING when the
// area has no priced pub (honest — no invented figures). All numbers come from
// PintFactStats; the last prose line is a dated observation window, never "live".

export default function FactBlock({
  stats,
  headingId,
  title,
}: {
  stats: PintFactStats;
  headingId: string;
  title: string;
}): ReactElement | null {
  if (!hasFactData(stats)) return null;

  const sentences = factBlockSentences(stats);

  return (
    <section className="factBlock" aria-labelledby={headingId}>
      <h2 id={headingId} className="factBlockTitle">
        {title}
      </h2>
      <div className="factBlockProse">
        {sentences.map((sentence) => (
          <p
            key={sentence}
          >
            {sentence}
          </p>
        ))}
      </div>
      <table className="factStatTable">
        <caption>Tracked pint prices in {stats.name}</caption>
        <tbody>
          <tr>
            <th scope="row">Average pint</th>
            <td>{formatPrice(stats.averageGbp)}
              <div className="factStatEvidence">
                <p>Across {stats.pubCount} tracked {stats.pubCount === 1 ? "pub" : "pubs"}.</p>
              </div>
            </td>
          </tr>
          <tr>
            <th scope="row">
              Cheapest pint
              {stats.minPubName ? ` · ${stats.minPubName}` : ""}
            </th>
            <td>{formatPrice(stats.minGbp)}<PintReceipt evidence={stats.minEvidence} /></td>
          </tr>
          {stats.maxGbp !== null &&
          stats.minGbp !== null &&
          stats.maxGbp > stats.minGbp ? (
            <tr>
              <th scope="row">
                Dearest tracked pint
                {stats.maxPubName ? ` · ${stats.maxPubName}` : ""}
              </th>
              <td>{formatPrice(stats.maxGbp)}<PintReceipt evidence={stats.maxEvidence} /></td>
            </tr>
          ) : null}
          <tr>
            <th scope="row">Tracked pubs</th>
            <td>{stats.pubCount}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

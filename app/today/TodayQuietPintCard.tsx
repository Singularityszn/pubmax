import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowRight } from "lucide-react";

import { ProseDisclosure } from "@/components/Disclosure";
import { PintPriceBadge } from "@/components/PriceBadge";

import type { QuietPintModule } from "@/lib/quietPint";

import "./quietPintCard.css";

type Props = { module: QuietPintModule | null };

export default function TodayQuietPintCard({ module }: Props) {
  if (!module || module.rows.length === 0) return null;
  const quietLabel = module.rows[0]?.quietLabel ?? null;

  return (
    <section
      className="todayCard"
      aria-labelledby="today-quiet-pint-title"
      data-testid="today-quiet-pint"
    >
      <h2 className="todayCardTitle" id="today-quiet-pint-title">
        A quiet pint, and a bit of history.
      </h2>
      {quietLabel ? (
        <p className="todayCardLine">
          {quietLabel}, the usual pattern for this hour rather than a live count.
        </p>
      ) : null}

      <ul className="quietPintList">
        {module.rows.map((row) => (
          <li key={row.id} className="quietPintRow">
            <div className="quietPintTop">
              <Link<string> className="quietPintLink quietPintName pressable" href={row.mapHref}>
                {row.name}
              </Link>
              {typeof row.priceGbp === "number" ? (
                <PintPriceBadge
                  className="quietPintPrice"
                  priceGbp={row.priceGbp}
                  venueId={row.id}
                  label={row.priceLabel ?? undefined}
                />
              ) : null}
            </div>
            {typeof row.priceGbp === "number" ? <>
              <p className="todayPriceEvidence">
                {row.priceEvidence?.drinkLabel || "Drink not recorded"}{row.priceEvidence?.servingSize ? ` · ${row.priceEvidence?.servingSize}` : ""}
              </p>

            </> : null}
            <div className="quietPintHeritage">
              <ProseDisclosure text={row.heritageLine} />
            </div>
            <p className="quietPintFoot">
              {[row.gradeLabel, row.eraLabel].filter(Boolean).join(" · ")}
              {row.sourceRef && (row.gradeLabel || row.eraLabel) ? " · " : null}
              {row.sourceRef ? (
                <a
                  className="quietPintSource"
                  href={row.sourceRef}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`Read history of ${row.name}`}
                >
                  Read history
                </a>
              ) : null}
            </p>
          </li>
        ))}
      </ul>

      <p className="todayCardFootRow">
        <Link href="/historic" className="todayInkLink">
          More historic pubs
          <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" />
        </Link>
      </p>
    </section>
  );
}

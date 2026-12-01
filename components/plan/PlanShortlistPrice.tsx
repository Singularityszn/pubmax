"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import PriceSourceName from "@/components/venue/PriceSourceName";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { cleanDrinkMeasure, drinkMeasureName } from "@/lib/drinkMeasure";
import { formatGbp } from "@/lib/formatGbp";
import { pintDropDoorHref } from "@/lib/landingHero";
import type { PintDrop } from "@/lib/pintDropShared";
import type { PintDropServing } from "@/lib/pintDropServing";
import type { ShortlistOption } from "@/lib/planShortlist";

type Report = PintDrop & { priceGbp: number };

function reportFor(drops: PintDrop[], venueId: string, pintName: string | null): Report | undefined {
  return drops.find((drop): drop is Report =>
    drop.venueId === venueId && drop.status === "visible" && drop.provenance !== "demo"
    && (drop.visibility === undefined || drop.visibility === "public" || drop.visibility === "anonymous")
    && Boolean(drop.id && drop.drink.trim())
    && typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0
    && Number.isFinite(Date.parse(drop.createdAt))
    && (!pintName || (cleanDrinkMeasure(drop.measure) === "pint"
      && drop.drink.trim().toLowerCase() === pintName.toLowerCase())),
  );
}

function servingForReport(report: Report): PintDropServing {
  return { drink: report.drink, measure: cleanDrinkMeasure(report.measure), measureLabel: report.measureLabel ?? "" };
}

export default function PlanShortlistPrice({ option }: { option: ShortlistOption }) {
  const { venueId, listedPint } = option;
  const pintName = listedPint?.pintName ?? null;
  const [reports, setReports] = useState<PintDrop[]>([]);
  const report = reportFor(reports, venueId, pintName);
  const serving = pintName ? { drink: pintName, measure: "pint" as const, measureLabel: "" }
    : report ? servingForReport(report) : undefined;

  useEffect(() => {
    let request: AbortController | undefined;
    function refresh() {
      request?.abort();
      const current = new AbortController();
      request = current;
      void fetch(`/api/pint-drops?venueId=${encodeURIComponent(venueId)}`, {
        credentials: "omit", signal: current.signal,
      }).then(async (response) => {
        const data = response.ok ? await response.json() as { drops: PintDrop[] } : null;
        if (!current.signal.aborted) setReports(data?.drops ?? []);
      }).catch(() => {
        if (!current.signal.aborted) setReports([]);
      });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      request?.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [venueId]);

  return (
    <div className="planShortlist__price">
      {listedPint?.observedOn && pintName ? (
        <div>
          <p><PintPriceBadge priceGbp={listedPint.priceGbp} venueId={venueId} /> {pintName} · Pint</p>
          <p className="planShortlist__priceSource">
            Menu checked <time dateTime={listedPint.observedOn}>{formatObservedDate(new Date(listedPint.observedOn))}</time>
            {" · "}<PriceSourceName label={listedPint.publisher?.label} url={listedPint.publisher?.url} />
          </p>
        </div>
      ) : null}
      {report ? (
        <div>
          <p><PriceBadge>{formatGbp(report.priceGbp)}</PriceBadge> {report.drink} · {drinkMeasureName(report.measure, report.measureLabel)}</p>
          <p className="planShortlist__priceSource">
            Price reported <time dateTime={report.createdAt}>{formatObservedDate(new Date(report.createdAt))}</time>
            {" · "}<Link href={`/p/${encodeURIComponent(report.id)}`}>View report</Link>
          </p>
        </div>
      ) : null}
      {listedPint || report ? <p className="planShortlist__note">Prices at the bar may differ.</p> : null}
      <div className="planShortlist__actions">
        <Button asChild>
          <Link href={pintDropDoorHref(venueId, undefined, serving)} prefetch={false}>Log what you paid</Link>
        </Button>
      </div>
    </div>
  );
}

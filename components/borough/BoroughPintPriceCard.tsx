"use client";

import { useEffect, useState } from "react";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";

import type { BoroughSummary } from "@/lib/boroughs";

type CityAreaResponse = {
  borough: string | null;
  averagePintGbp: number | null;
  asOf: string | null;
  error?: string;
};

type BoroughPintPriceCardProps = {
  boroughName: string;
  ourCheapestPint: BoroughSummary["cheapestPint"];
};

/**
 * CityMCP-sourced average pint price for the borough — a small provenance-
 * labelled chip on the borough page's header. Client-fetched (CityMCP is a
 * live upstream, not baked into the static dataset build at build time) and
 * fail-soft: a missing/errored response just renders nothing, never a
 * broken chip. Always labelled "CityMCP" — never presented as our own
 * community data, since it isn't.
 */
export default function BoroughPintPriceCard({
  boroughName,
  ourCheapestPint,
}: BoroughPintPriceCardProps) {
  const [area, setArea] = useState<CityAreaResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const qs = new URLSearchParams({ borough: boroughName });
    void loadSurfaceJson<CityAreaResponse>(
      `/api/citymcp/area?${qs.toString()}`,
      {
        signal: controller.signal,
        validate: (body) =>
          Boolean(
            body &&
              typeof body === "object" &&
              "averagePintGbp" in body &&
              "borough" in body,
          ),
      },
      (body) => setArea(body),
    );
    return () => controller.abort();
  }, [boroughName]);

  if (!area || typeof area.averagePintGbp !== "number") return null;

  const comparison = ourCheapestPint && ourCheapestPint.evidence.priceGbp < area.averagePintGbp ? ourCheapestPint : null;

  return (
    <div className="boroughPintChip" role="status">
      <p className="boroughPintChipAverage">
        <span>Average pint in {boroughName}: £{area.averagePintGbp.toFixed(2)}</span>
      </p>
      {comparison ? (
        <div className="boroughPintChipCompare boroughPriceEvidence">
          <p>Our map&rsquo;s cheapest here is £{comparison.evidence.priceGbp.toFixed(2)} at {comparison.venueName}.</p>
          <p>{comparison.evidence.drinkLabel || "Drink not recorded"} · {comparison.evidence.servingSize || "Serving not recorded"}</p>

        </div>
      ) : null}
    </div>
  );
}

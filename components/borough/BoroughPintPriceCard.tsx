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
 * CityMCP supplies the average pint price for the borough header. It is
 * fetched at runtime rather than baked into the static dataset. A missing
 * or failed response renders nothing.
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
          <p>{comparison.evidence.drinkLabel || "Drink not recorded"}{comparison.evidence.servingSize ? ` · ${comparison.evidence.servingSize}` : ""}</p>

        </div>
      ) : null}
    </div>
  );
}

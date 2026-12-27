import type { PriceCurrency } from "@/lib/formatGbp";
import { formatPrice } from "@/lib/venues";
import { routeTotalBasisLabel, type RouteLegsSummary, type RoutePace } from "@/lib/routeLegs";

type RouteMetricsProps = {
  summaryTotal: number | null;
  currency?: PriceCurrency | null;
  legSummary: RouteLegsSummary;
  pace: RoutePace;
  journeyTotalMinutes: number | null;
  journeyLoading: boolean;
  routeLength: number;
  incomplete?: boolean;
  pricedStopCount: number;
  stopNoun: string;
  routeHeritageCount: number;
  routeWaterCount: number;
  routeWriterCount: number;
};

export default function RouteMetrics({
  summaryTotal, currency = "GBP",
  legSummary,
  pace,
  journeyTotalMinutes,
  journeyLoading,
  routeLength,
  incomplete,
  pricedStopCount,
  stopNoun,
  routeHeritageCount,
  routeWaterCount,
  routeWriterCount,
}: RouteMetricsProps) {
  const basis = routeTotalBasisLabel(legSummary);
  return (
    <div className="routeMetrics">
      <div>
        <span className={summaryTotal === null ? "routeMetricsWord" : undefined}>
          {!currency ? "Pounds and euros" : summaryTotal === null ? "Not recorded" : formatPrice(summaryTotal, currency)}
        </span>
        <small>
          {!currency ? "no combined total" : summaryTotal === null
            ? "round total"
            : pricedStopCount < routeLength
              ? `known subtotal · ${pricedStopCount} of ${routeLength} stops priced`
              : "round total"}
        </small>
      </div>
      {!incomplete ? <div>
        <span>{legSummary.totalKm.toFixed(1)} km</span>
        <small>{basis}</small>
      </div> : null}
      {legSummary.legs.length > 0 ? (
        <div>
          <span>{legSummary.totalMinutes} min</span>
          <small>{pace === "run" ? "estimated run" : "estimated walk"}</small>
        </div>
      ) : null}
      {typeof journeyTotalMinutes === "number" ? (
        <div title="Live TfL travel time between stops if you leave now.">
          <span>{Math.round(journeyTotalMinutes)} min</span>
          <small>TfL between stops</small>
        </div>
      ) : journeyLoading ? (
        <div>
          <span>…</span>
          <small>TfL loading</small>
        </div>
      ) : null}
      <div>
        <span>{routeLength}</span>
        <small>{routeLength === 1 ? stopNoun : `${stopNoun}s`}</small>
      </div>
      <div>
        <span>{routeHeritageCount}</span>
        <small>story pubs</small>
      </div>
      <div>
        <span>{routeWaterCount}</span>
        <small>by water</small>
      </div>
      <div>
        <span>{routeWriterCount}</span>
        <small>writer picks</small>
      </div>
    </div>
  );
}

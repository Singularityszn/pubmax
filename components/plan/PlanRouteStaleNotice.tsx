"use client";

/** Why the route on screen needs a refresh: an edit in this visit, or a check that came back from the device or ran out. */
export type RouteStaleCause = "changed" | "unchecked";

const STALE_REASON: Record<RouteStaleCause, string> = {
  changed: "Your plan changed.",
  unchecked: "Opening hours may have changed since this route was built.",
};

export default function PlanRouteStaleNotice({ cause, sorting, disabled, onRegenerate }: {
  cause: RouteStaleCause;
  sorting: boolean;
  disabled: boolean;
  onRegenerate: () => void;
}) {
  return (
    <div className="planComposer__routeStale" role="group" aria-labelledby="plan-route-stale-title">
      <div>
        <strong id="plan-route-stale-title">Refresh the route</strong>
        <span>{STALE_REASON[cause]}</span>
      </div>
      <button
        type="button"
        className="planComposer__regenerate"
        onClick={onRegenerate}
        disabled={disabled}
        aria-busy={sorting}
      >
        {sorting ? "Refreshing…" : "Regenerate route"}
      </button>
    </div>
  );
}

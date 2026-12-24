import { CalendarDays, ExternalLink, UtensilsCrossed } from "lucide-react";

import { trackEvent } from "@/lib/analytics";
import { countVenueSignal } from "@/lib/venueCounts";
import {
  venueExternalActions,
  type VenueExternalAction,
} from "@/lib/venueExternalActions";
import type { Venue } from "@/lib/venues";

import "./venueActionStrip.css";

function ActionIcon({ kind }: { kind: VenueExternalAction["kind"] }) {
  if (kind === "book") return <CalendarDays size={16} aria-hidden="true" />;
  if (kind === "menu" || kind === "order") {
    return <UtensilsCrossed size={16} aria-hidden="true" />;
  }
  return <ExternalLink size={16} aria-hidden="true" />;
}

type VenueActionStripProps = {
  venue: Venue;
  className?: string;
  /**
   * Which external actions this surface may print. Booking belongs to Overview
   * ALONE: on the Drinks tab the search-tier fallback rendered as a dashed
   * "Find booking" box floating above "We don't have this pub's drinks yet",
   * where it answered a question nobody on that tab had asked (design
   * judgement 2026-08-01, finding 2.16). Menu and website links stay, because
   * a menu link IS what the Drinks tab is about.
   */
  omitKinds?: readonly VenueExternalAction["kind"][];
};

/**
 * Book / Menu / website CTAs for a selected venue. Renders nothing when no
 * external URLs exist — never a dead button.
 */
export default function VenueActionStrip({ venue, className, omitKinds }: VenueActionStripProps) {
  const actions = venueExternalActions(venue).filter(
    (action) => !omitKinds?.includes(action.kind),
  );
  if (actions.length === 0) return null;

  return (
    <div
      className={`venueActionStrip${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={actions.map((a) => a.label).join(", ")}
    >
      {actions.map((action) => (
        <a
          key={action.kind}
          className={`venueActionStrip__btn venueActionStrip__btn--${action.kind}`}
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          data-tier={action.tier}
          onClick={() => {
            if (action.kind === "menu") countVenueSignal(venue.id, "menu");
            if (action.kind === "book") countVenueSignal(venue.id, "booking");
            if (action.kind === "menu") trackEvent("pub_menu_clicked");
            if (action.kind === "book") trackEvent("booking_click", {
              venueId: venue.id, tier: action.tier ?? "search",
            });
          }}
        >
          <ActionIcon kind={action.kind} />
          <span>{action.label}</span>
          <ExternalLink size={14} className="venueActionStrip__ext" aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

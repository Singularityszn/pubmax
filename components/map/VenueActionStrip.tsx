import { CalendarDays, ExternalLink, UtensilsCrossed } from "lucide-react";

import { trackEvent } from "@/lib/analytics";
import { countVenueSignal, trackBookingClick } from "@/lib/venueCounts";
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
  omitKinds?: readonly VenueExternalAction["kind"][];
};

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
            if (action.kind === "menu") {
              countVenueSignal(venue.id, "menu");
              trackEvent("pub_menu_clicked");
            }
            if (action.kind === "book") trackBookingClick(venue.id, action.tier ?? "search");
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

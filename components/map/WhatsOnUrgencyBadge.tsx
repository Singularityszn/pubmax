import { listingUrgency, type ListingUrgency } from "@/lib/whatsOnBadges";
import type { WhatsOnRow } from "@/lib/whatsOn";

import "./whatsOnUrgencyBadge.css";

export function WhatsOnUrgencyBadge({
  row,
  now,
  shownLabel,
}: {
  row: WhatsOnRow;
  now?: Date;
  shownLabel?: string;
}): React.JSX.Element | null {
  const urgency: ListingUrgency | null = listingUrgency(row, now);
  if (!urgency || urgency.label === shownLabel) return null;
  return (
    <span className="whatsOnUrgencyBadge" data-tier={urgency.tier}>
      {urgency.label}
    </span>
  );
}

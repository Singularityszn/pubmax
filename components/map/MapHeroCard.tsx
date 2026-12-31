import { ICON_SIZE } from "@/lib/iconScale";
import { X } from "lucide-react";

import { ProseDisclosure } from "@/components/Disclosure";
import type { Venue } from "@/lib/venues";

export default function MapHeroCard({
  venue,
  onDismiss,
  onVisit,
}: {
  venue: Venue;
  onDismiss: () => void;
  onVisit: (venueId: string) => void;
}) {
  const heritageNote = venue.curation.heritageNote;
  if (!heritageNote) return null;

  return (
    <aside className="mapHeroCard" aria-label="Featured pub">
      <div className="mapHeroCardHead">
        <span>{venue.curation.heritageEra ?? "Historic pub"}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
        >
          <X size={ICON_SIZE.control} />
        </button>
      </div>
      <strong>{venue.name}</strong>
      <div className="mapHeroCopy">
        <ProseDisclosure text={heritageNote} />
      </div>
      <button
        type="button"
        className="mapHeroVisit"
        onClick={() => onVisit(venue.id)}
      >
        Visit
      </button>
    </aside>
  );
}

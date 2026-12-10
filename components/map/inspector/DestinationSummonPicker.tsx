"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { Sheet } from "@/components/ui/sheet";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import SummonMatesDialog from "./SummonMatesDialog";

/** The map owns ranking. This adapter preserves its order and sends nothing. */
export default function DestinationSummonPicker({
  destinationName,
  rankedPubs,
  onClose,
}: {
  destinationName: string;
  rankedPubs: readonly Venue[];
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pubs = rankedPubs.filter((venue) => isPubVenueKind(venue.kind));
  const selected = pubs.find((venue) => venue.id === selectedId);
  if (selected) return <SummonMatesDialog venue={selected} onClose={onClose} />;
  return (
    <Sheet kind="venue-list" title={`Summon to ${destinationName}`} onClose={onClose}>
      <p className="type-meta">Choose a pub, then choose a time and the mates you want to invite.</p>
      {pubs.length ? (
        <RowList label={`Pubs near ${destinationName}`}>
          {pubs.map((venue) => (
            <RowListItem key={venue.id} title={venue.name} trailing={
              <Button type="button" variant="secondary" onClick={() => setSelectedId(venue.id)} aria-label={`Choose ${venue.name}`}>
                Choose
              </Button>
            } />
          ))}
        </RowList>
      ) : <p className="type-meta">No pubs are available for this destination. Choose another area on the map.</p>}
    </Sheet>
  );
}

"use client";

import { useEffect, useState, type ComponentType } from "react";

import { Button } from "@/components/ui/button";
import type { NearDrinkId } from "@/lib/nearDrinks";

export type NearDrinkFinderProps = {
  /** Where the walk starts: the visitor's own spot or an area they picked. */
  centre: { lat: number; lng: number };
  /** The drink the map shows now. */
  drink?: NearDrinkId | null;
  /** Opens the pub in place and returns true. Without it, or on false, the link opens the map. */
  onOpenPub?: (pub: { id: string; lat: number; lng: number }) => boolean;
};

/**
 * Loads the drink search only once a visitor has a place to search from. A failed
 * download offers another try, where a lazy component would take the whole answer down.
 */
export default function NearDrinks(props: NearDrinkFinderProps) {
  const [Finder, setFinder] = useState<ComponentType<NearDrinkFinderProps> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let current = true;
    import("./NearDrinkFinder").then(
      (loaded) => { if (current) setFinder(() => loaded.default); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [failed]);
  if (Finder) return <Finder {...props} />;
  return failed ? (
    <div role="status">
      <p>We couldn’t load the drink search.</p>
      <Button type="button" variant="secondary" onClick={() => setFailed(false)}>Try again</Button>
    </div>
  ) : null;
}

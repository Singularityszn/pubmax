"use client";

import { useEffect, useState } from "react";

import { fetchLoggedPints } from "@/components/nearme/fetchLoggedPints";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { isUkBaseId } from "@/lib/ukBasePubs";

const NONE: ReadonlyMap<string, NearPriceTrustItem> = new Map();

/**
 * The pubs of the UK layer where a drinker's logged pint is the price. Read once the priced pins have painted, and
 * again when a report arrives. A failed read keeps the last answer.
 */
export function useLoggedBasePints(enabled: boolean, reports: ReadonlySet<string> | null): ReadonlyMap<string, NearPriceTrustItem> {
  const [read, setRead] = useState({ key: "", pints: NONE });
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void fetchLoggedPints().then((results) => {
      if (!current || !results) return;
      const pints = results.filter((pint) => isUkBaseId(pint.venueId));
      const key = JSON.stringify(pints);
      // A new map restarts the layer's stream, so an equal answer keeps the old one.
      setRead((held) => held.key === key || (pints.length === 0 && held.pints === NONE) ? held
        : { key, pints: new Map(pints.map((pint) => [pint.venueId, pint])) });
    });
    return () => { current = false; };
  }, [enabled, reports]);
  return read.pints;
}

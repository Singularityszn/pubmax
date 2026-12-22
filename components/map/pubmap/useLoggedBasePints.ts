"use client";

import { useEffect, useMemo, useState } from "react";

import { fetchLoggedPints } from "@/components/nearme/fetchLoggedPints";
import { knownBasePints, pintsByBasePub } from "@/lib/loggedPints";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { isUkBaseId } from "@/lib/ukBasePubs";
import type { VenueSignal } from "@/lib/venueSignal";

const RETRY_AFTER_MS = 2_000;
/** The pins already stand at their listed prices, so the second read may wait for a slow store. */
const RETRY_WAIT_MS = 20_000;

/**
 * The pubs of the UK layer where a drinker's logged pint is the price. The map asks the server once, when the priced
 * pins have painted, and once more after a failed read. A sheet that opens and the reader's own log bring their
 * figures through `signals`, so a new figure reaches the pin without another read.
 */
export function useLoggedBasePints(enabled: boolean, signals: ReadonlyMap<string, VenueSignal> | null | undefined) {
  const [answer, setAnswer] = useState<readonly NearPriceTrustItem[] | null>(null);
  const unanswered = enabled && answer === null;
  useEffect(() => {
    if (!unanswered) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (waitMs?: number) => {
      const results = await fetchLoggedPints(waitMs);
      if (!current) return;
      if (results) setAnswer(results.filter((pint) => isUkBaseId(pint.venueId)));
      else if (waitMs === undefined) timer = setTimeout(() => void read(RETRY_WAIT_MS), RETRY_AFTER_MS);
    };
    void read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [unanswered]);
  // A new map restarts the layer's stream, so a figure that the answer already holds changes nothing.
  const knownKey = useMemo(() => JSON.stringify(knownBasePints(signals).filter((pint) =>
    !answer?.some(({ venueId, price, confirmed }) => venueId === pint.venueId && price === pint.price && confirmed === pint.confirmed))), [answer, signals]);
  return useMemo(() => pintsByBasePub(answer ?? [], JSON.parse(knownKey) as ReturnType<typeof knownBasePints>), [answer, knownKey]);
}

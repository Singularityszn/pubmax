"use client";

import { useEffect, useState } from "react";
import { publishedDeal } from "./publishedDeal";

import type { PublicOperatorFact } from "@/lib/operatorFacts";
import { OPENING_PREFIX, publishedOpening } from "@/lib/pubOpenings";
import { discardBody } from "@/lib/responseBody";
import { useStaggeredRead } from "@/lib/useStaggeredRead";

const NONE: readonly PublicOperatorFact[] = [];

// One pub's blocks open together, so they share the request that is on the wire.
// Nothing is kept after it answers: a deal the pub ended is gone on the next open.
const onTheWire = new Map<string, Promise<readonly PublicOperatorFact[] | null>>();

publishedDeal.addEventListener("publish", (event) => {
  onTheWire.delete((event as CustomEvent<string>).detail);
});

function readOperatorFacts(venueId: string): Promise<readonly PublicOperatorFact[] | null> {
  const shared = onTheWire.get(venueId);
  if (shared) return shared;
  const read = fetch(`/api/operator-facts?venueId=${encodeURIComponent(venueId)}`, {
    headers: { accept: "application/json" },
  })
    .then(async (response) => {
      if (!response.ok) {
        discardBody(response);
        return null;
      }
      const facts = ((await response.json()) as { facts?: unknown } | null)?.facts;
      return Array.isArray(facts) ? (facts as PublicOperatorFact[]) : NONE;
    })
    .catch(() => null)
    .finally(() => { if (onTheWire.get(venueId) === read) onTheWire.delete(venueId); });
  onTheWire.set(venueId, read);
  return read;
}

/**
 * What one pub has published, or nothing while the read is out or after it
 * fails. The read waits for the sheet's last phase (lib/useStaggeredRead.ts),
 * so it never joins the first burst.
 */
export function useOperatorFacts(venueId: string): readonly PublicOperatorFact[] {
  const ready = useStaggeredRead(3, venueId);
  const [read, setRead] = useState<{ venueId: string; facts: readonly PublicOperatorFact[] } | null>(null);

  useEffect(() => {
    if (!ready || !venueId) return;
    let revision = 0;
    const load = () => {
      const request = ++revision;
      void readOperatorFacts(venueId).then((facts) => {
        if (request === revision && facts) setRead({ venueId, facts });
      });
    };
    load();
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === venueId) load();
    };
    publishedDeal.addEventListener("publish", refresh);
    return () => {
      revision++;
      publishedDeal.removeEventListener("publish", refresh);
    };
  }, [ready, venueId]);

  useEffect(() => {
    if (!read || read.venueId !== venueId) return;
    const now = Date.now();
    const deadlines = read.facts.filter((fact) => fact.body?.startsWith(OPENING_PREFIX))
      .map((fact) => publishedOpening(fact, now)?.expiresAt ?? now);
    if (!deadlines.length) return;
    const timer = window.setTimeout(() => {
      const at = Date.now();
      setRead((current) => current !== read ? current : {
        venueId,
        facts: read.facts.filter((fact) => !fact.body?.startsWith(OPENING_PREFIX) || publishedOpening(fact, at)),
      });
    }, Math.min(...deadlines) - now);
    return () => window.clearTimeout(timer);
  }, [read, venueId]);

  return read && read.venueId === venueId ? read.facts : NONE;
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useOptimisticSpillRetry } from "@/components/feed/useOptimisticSpillRetry";
import {
  emitOptimisticSpillChange,
  isSendingSpill,
  OPTIMISTIC_SPILL_EVENT,
  OPTIMISTIC_SPILL_SEND_LIMIT_MS,
  readOptimisticSpills,
  writeOptimisticSpills,
  type StoredOptimisticSpill,
} from "@/lib/optimisticSpillPost";
import { normalizeHandle } from "@/lib/profileHandle";
import { venueMapUrl } from "@/lib/venueMapUrl";

function removeUnsent(...clientRequestIds: string[]) {
  writeOptimisticSpills(window.localStorage, readOptimisticSpills(window.localStorage)
    .filter((entry) => !clientRequestIds.includes(entry.clientRequestId)));
  emitOptimisticSpillChange();
}

function isBy(entry: StoredOptimisticSpill, handle: string) {
  return normalizeHandle(entry.retry?.handle ?? entry.drop.handle) === normalizeHandle(handle);
}

export default function PintDropRecovery({ handle }: { handle: string }) {
  const [entries, setEntries] = useState<StoredOptimisticSpill[]>([]);
  const [refused, setRefused] = useState<StoredOptimisticSpill[]>([]);
  const retry = useOptimisticSpillRetry();

  useEffect(() => {
    // Removing one reads the list again, and full storage keeps it, so each is taken once.
    const taken = new Set<string>();
    const read = () => {
      const stored = readOptimisticSpills(window.localStorage);
      setEntries(stored);
      // A refused price says why once, here. It cannot be sent again, so it does not stay.
      const shown = stored.filter((entry) => entry.drop.optimistic?.refused && isBy(entry, handle) && !taken.has(entry.clientRequestId));
      if (!shown.length) return;
      const ids = shown.map(({ clientRequestId }) => clientRequestId);
      ids.forEach((id) => taken.add(id));
      setRefused((current) => [...shown, ...current]);
      removeUnsent(...ids);
    };
    void Promise.resolve().then(read);
    window.addEventListener(OPTIMISTIC_SPILL_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(OPTIMISTIC_SPILL_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, [handle]);

  // Read again once a send that is on screen has run out of time.
  useEffect(() => {
    if (!entries.some(isSendingSpill)) return;
    const timer = window.setTimeout(emitOptimisticSpillChange, OPTIMISTIC_SPILL_SEND_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [entries]);

  const unsent = entries.filter((entry) => entry.drop.optimistic && !entry.drop.optimistic.refused && isBy(entry, handle));
  const notPosted = refused.filter((entry) => isBy(entry, handle));

  return <>
    {notPosted.length ? (
      <section className="socialOutbox" aria-label="Not posted">
        <h2>Not posted</h2>
        <ul>
          {notPosted.map(({ clientRequestId, drop }) => (
            <li key={clientRequestId} className="socialOutboxItem">
              <Link<string> prefetch={false} href={venueMapUrl(drop.venueId)}>{drop.venueName || "View pub"}</Link>
              <p>{drop.drink}</p>
              <p role="alert">{drop.optimistic?.message}</p>
            </li>
          ))}
        </ul>
      </section>
    ) : null}
    {unsent.length ? <section className="socialOutbox" aria-label="Unsent prices">
      <h2>Unsent prices</h2>
      <ul>
        {unsent.map(({ clientRequestId, drop }) => (
          <li key={clientRequestId} className="socialOutboxItem">
            <Link<string> prefetch={false} href={venueMapUrl(drop.venueId)}>{drop.venueName || "View pub"}</Link>
            <p>{drop.drink}</p>
            <p role="status">{drop.optimistic?.message}</p>
            {drop.optimistic?.state === "failed" ? (
              <div className="socialOutboxActions">
                {drop.optimistic.canRetry ? (
                  <Button type="button" variant="secondary" onClick={() => void retry(clientRequestId)}>
                    Retry
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" onClick={() => removeUnsent(clientRequestId)}>
                  Remove
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section> : null}
  </>;
}

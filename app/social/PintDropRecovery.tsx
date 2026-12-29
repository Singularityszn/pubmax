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

function removeUnsent(clientRequestId: string) {
  writeOptimisticSpills(window.localStorage, readOptimisticSpills(window.localStorage)
    .filter((entry) => entry.clientRequestId !== clientRequestId));
  emitOptimisticSpillChange();
}

export default function PintDropRecovery({ handle }: { handle: string }) {
  const [entries, setEntries] = useState<StoredOptimisticSpill[]>([]);
  const retry = useOptimisticSpillRetry();

  useEffect(() => {
    const read = () => setEntries(readOptimisticSpills(window.localStorage));
    void Promise.resolve().then(read);
    window.addEventListener(OPTIMISTIC_SPILL_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(OPTIMISTIC_SPILL_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);

  // Read again once a send that is on screen has run out of time.
  useEffect(() => {
    if (!entries.some(isSendingSpill)) return;
    const timer = window.setTimeout(emitOptimisticSpillChange, OPTIMISTIC_SPILL_SEND_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [entries]);

  const unsent = entries.filter((entry) => entry.drop.optimistic
    && normalizeHandle(entry.retry?.handle ?? entry.drop.handle) === normalizeHandle(handle));
  if (!unsent.length) return null;

  return (
    <section className="socialOutbox" aria-label="Unsent Pint Drops">
      <h2>Unsent Pint Drops</h2>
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
    </section>
  );
}

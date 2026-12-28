"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { waitUnlessAborted } from "@/lib/abortableDelay";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { groupsOf } from "@/lib/groupsOf";
import { mapReadChunkSize, singleGroupRetry } from "@/lib/mapReadChunks";
import { discardBody } from "@/lib/responseBody";

type Read = { stamp: string; value: PublicPricePresence; expiresAt: number };
const reads = new Map<string, Read>();
const REUSE_MS = 60_000;
const MAX_READS = 5000;

/** What this page already read for these pubs, while each answer is fresh and its report unchanged. */
function readsInHand(key: string): Map<string, PublicPricePresence> {
  const held = new Map<string, PublicPricePresence>();
  for (const [id, stamp] of JSON.parse(key) as [string, string][]) {
    const cached = reads.get(id);
    if (cached?.stamp === stamp && cached.expiresAt > Date.now()) held.set(id, cached.value);
  }
  return held;
}

async function readBatch(ids: string[], signal: AbortSignal) {
  const params = new URLSearchParams({ scope: "base-price-presence" });
  ids.forEach((id) => params.append("venueId", id));
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 10_000);
  try {
    const response = await fetch(`/api/price-submit?${params}`, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) {
      const seconds = response.status === 429 ? Number(response.headers.get("Retry-After")) : 0;
      discardBody(response);
      const delay = Number.isInteger(seconds) && seconds > 0 && seconds <= 60 ? seconds * 1000 : 0;
      return response.status === 429 ? { limited: true, delay } as const : { limited: false, refused: response.status } as const;
    }
    const body = await response.json();
    if (body?.degraded) return null;
    const values = new Map<string, PublicPricePresence>();
    for (const id of ids) {
      const value = body?.presence?.[id];
      values.set(id, value === "absent" || value === "present" ? value : "unknown");
    }
    return { limited: false, values } as const;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

type Batch = {
  entries: Map<string, Read>;
  controller: AbortController;
  result: ReturnType<typeof readBatch>;
};

function startBatch(entries: [string, Read][]): Batch {
  const controller = new AbortController();
  const result = readBatch(entries.map(([id]) => id), controller.signal);
  return { entries: new Map(entries), controller, result };
}

export function useBasePricePresence(ids: readonly string[], evidence: ReadonlyMap<string, string>): ReadonlyMap<string, PublicPricePresence> {
  const key = JSON.stringify(ids.map((id) => [id, evidence.get(id) ?? ""]));
  const active = useRef<Batch | null>(null);
  useEffect(() => () => {
    active.current?.controller.abort();
    active.current = null;
  }, []);
  const [read, setRead] = useState<{ key: string; values: Map<string, PublicPricePresence> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const requested = JSON.parse(key) as [string, string][];
    void (async () => {
      const known = new Map<string, PublicPricePresence>();
      const pending = active.current;
      const overlap: [string, Read][] = [];
      const missing: [string, Read][] = [];
      for (const [id, stamp] of requested) {
        const cached = reads.get(id);
        if (cached?.stamp === stamp && cached.expiresAt > Date.now()) {
          known.set(id, cached.value);
          continue;
        }
        if (cached?.stamp === stamp && pending?.entries.get(id) === cached) {
          overlap.push([id, cached]);
          continue;
        }
        // A changed report invalidates the previous answer, even if its old stamp returns.
        const entry: Read = { stamp, value: "unknown", expiresAt: 0 };
        reads.delete(id);
        reads.set(id, entry);
        missing.push([id, entry]);
      }
      while (reads.size > MAX_READS) reads.delete(reads.keys().next().value!);
      if (known.size) setRead({ key, values: known });
      const queue = groupsOf(missing, mapReadChunkSize("base-price-presence"));
      // Streaming more pins changes the viewport before the first reply arrives.
      if (overlap.length) queue.unshift(overlap);
      else if (pending) {
        pending.controller.abort();
        active.current = null;
      }
      for (let index = 0; index < queue.length && !signal.aborted; index += 1) {
        const entries = queue[index]!;
        // A refusal from an older server can shrink the size mid-read.
        const size = mapReadChunkSize("base-price-presence");
        if (!active.current && entries.length > size) {
          queue.splice(index + 1, 0, ...groupsOf(entries, size));
          continue;
        }
        const batch = active.current ?? startBatch(entries);
        active.current = batch;
        let result = await batch.result;
        if (signal.aborted) return;
        active.current = null;
        if (result?.limited) {
          // Stop the queue, then recheck once only if this view is still current.
          if (!result.delay || !await waitUnlessAborted(result.delay, signal)) return;
          result = await readBatch(entries.map(([id]) => id), signal);
          if (result?.limited) return;
        }
        if (signal.aborted) return;
        if (!result) continue;
        if (result.refused !== undefined) {
          // An older server refuses a multi-group read. Ask again in its pieces.
          if (singleGroupRetry("base-price-presence", result.refused, batch.entries.size)) queue.splice(index + 1, 0, entries);
          continue;
        }
        const values = new Map<string, PublicPricePresence>();
        for (const [id, entry] of entries) {
          const value = result.values.get(id);
          if (value) values.set(id, value);
          if (value && value !== "unknown" && reads.get(id) === entry) {
            entry.value = value;
            entry.expiresAt = Date.now() + REUSE_MS;
          }
        }
        setRead((current) => ({ key, values: new Map([...(current?.key === key ? current.values : []), ...values]) }));
      }
    })();
    return () => controller.abort();
  }, [key]);
  // A new set of pubs starts from the answers in hand, so a pub in both sets keeps its estimate.
  return useMemo(() => read?.key === key ? read.values : readsInHand(key), [key, read]);
}

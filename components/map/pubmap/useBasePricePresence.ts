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
type Job = { entries: [string, Read][]; batch?: Batch };

/** Reads one view keeps in flight, the same bound as the provisional read beside it. */
const MAX_IN_FLIGHT = 2;

function startBatch(entries: [string, Read][]): Batch {
  const controller = new AbortController();
  const result = readBatch(entries.map(([id]) => id), controller.signal);
  return { entries: new Map(entries), controller, result };
}

export function useBasePricePresence(ids: readonly string[], evidence: ReadonlyMap<string, string>): ReadonlyMap<string, PublicPricePresence> {
  const key = JSON.stringify(ids.map((id) => [id, evidence.get(id) ?? ""]));
  const active = useRef<Batch[]>([]);
  useEffect(() => () => {
    for (const batch of active.current) batch.controller.abort();
    active.current = [];
  }, []);
  const [read, setRead] = useState<{ key: string; values: Map<string, PublicPricePresence> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const requested = JSON.parse(key) as [string, string][];
    void (async () => {
      const known = new Map<string, PublicPricePresence>();
      const overlap = new Map<Batch, [string, Read][]>();
      const missing: [string, Read][] = [];
      for (const [id, stamp] of requested) {
        const cached = reads.get(id);
        if (cached?.stamp === stamp && cached.expiresAt > Date.now()) {
          known.set(id, cached.value);
          continue;
        }
        const pending = cached?.stamp === stamp ? active.current.find((batch) => batch.entries.get(id) === cached) : undefined;
        if (cached && pending) {
          const share = overlap.get(pending) ?? [];
          share.push([id, cached]);
          overlap.set(pending, share);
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
      // Streaming more pins changes the viewport before the first replies arrive.
      // A read this view still needs stays in flight. The others stop.
      for (const batch of active.current) if (!overlap.has(batch)) batch.controller.abort();
      active.current = [...overlap.keys()];
      const queue: Job[] = [...overlap].map(([batch, entries]) => ({ entries, batch }));
      for (const entries of groupsOf(missing, mapReadChunkSize("base-price-presence"))) queue.push({ entries });
      // False once a rate limit ends this view's reads. Pending while a recheck waits.
      let open = Promise.resolve(true);
      const worker = async () => {
        while (await open && !signal.aborted) {
          const job = queue.shift();
          if (!job) return;
          const { entries } = job;
          // A refusal from an older server can shrink the size mid-read.
          const size = mapReadChunkSize("base-price-presence");
          if (!job.batch && entries.length > size) {
            queue.unshift(...groupsOf(entries, size).map((piece) => ({ entries: piece })));
            continue;
          }
          const batch = job.batch ?? startBatch(entries);
          if (!job.batch) active.current.push(batch);
          let result = await batch.result;
          if (signal.aborted) return;
          active.current = active.current.filter((other) => other !== batch);
          if (result?.limited) {
            // Stop the queue, then recheck once only if this view is still current.
            const { delay } = result;
            const recheck = (async () => {
              if (!delay || !await waitUnlessAborted(delay, signal)) return "stop";
              const again = await readBatch(entries.map(([id]) => id), signal);
              return again?.limited ? "stop" : again;
            })();
            open = Promise.all([open, recheck]).then(([before, again]) => before && again !== "stop");
            const again = await recheck;
            if (again === "stop") return;
            result = again;
          }
          if (signal.aborted) return;
          if (!result) continue;
          if (result.refused !== undefined) {
            // An older server refuses a multi-group read. Ask again in its pieces.
            if (singleGroupRetry("base-price-presence", result.refused, batch.entries.size)) queue.unshift({ entries });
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
      };
      await Promise.all(Array.from({ length: MAX_IN_FLIGHT }, worker));
    })();
    return () => controller.abort();
  }, [key]);
  // A new set of pubs starts from the answers in hand, so a pub in both sets keeps its estimate.
  return useMemo(() => read?.key === key ? read.values : readsInHand(key), [key, read]);
}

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

/** Reads one view keeps in flight once it has an answer, the same bound as the provisional read beside it. */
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
      // One read at a time until this view has an answer, so a view the reader leaves at once costs one read.
      // After a rate limit it stays one at a time, as it was before reads went out in pairs.
      let width = 1;
      let inFlight = 0;
      let limited = false;
      let rechecking = false;
      let stopped = false;
      const handle = async ({ entries, batch: reused }: Job) => {
        const batch = reused ?? startBatch(entries);
        if (!reused) active.current.push(batch);
        let result = await batch.result;
        if (signal.aborted) return;
        active.current = active.current.filter((other) => other !== batch);
        if (result?.limited) {
          limited = true;
          width = 1;
          // A read refused while a recheck waits goes back in the queue. It sends nothing of its own.
          if (rechecking) return void queue.unshift({ entries });
          // Recheck once, only if this view is still current. A second refusal ends this view's reads.
          rechecking = true;
          const again = result.delay && await waitUnlessAborted(result.delay, signal)
            ? await readBatch(entries.map(([id]) => id), signal)
            : result;
          if (signal.aborted) return;
          rechecking = false;
          if (again?.limited) return void (stopped = true);
          result = again;
        }
        if (!result) return;
        if (result.refused !== undefined) {
          // An older server refuses a multi-group read. Ask again in its pieces.
          if (singleGroupRetry("base-price-presence", result.refused, batch.entries.size)) queue.unshift({ entries });
          return;
        }
        if (!limited) width = MAX_IN_FLIGHT;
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
      };
      // The check and the send share one synchronous step, so no read leaves after a refusal closed the way.
      const pump = () => {
        while (!signal.aborted && !stopped && inFlight < width) {
          const job = queue.shift();
          if (!job) return;
          // A refusal from an older server can shrink the size mid-read.
          const size = mapReadChunkSize("base-price-presence");
          if (!job.batch && job.entries.length > size) {
            queue.unshift(...groupsOf(job.entries, size).map((entries) => ({ entries })));
            continue;
          }
          inFlight += 1;
          void handle(job).then(() => {
            inFlight -= 1;
            pump();
          });
        }
      };
      pump();
    })();
    return () => controller.abort();
  }, [key]);
  // A new set of pubs starts from the answers in hand, so a pub in both sets keeps its estimate.
  return useMemo(() => read?.key === key ? read.values : readsInHand(key), [key, read]);
}

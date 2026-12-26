import { useEffect, useState } from "react";

import { compositeActionSignal } from "@/lib/authedFetch";
import { localBeerCell } from "@/lib/localBeerCell";
import type { UkBasePubListRow } from "@/lib/mapVenueList";

type Prices = ReadonlyMap<string, number>;
type Answer = { key: string; attempt: number; prices: Prices | null };

async function readCell(beer: string, cell: string, signal: AbortSignal): Promise<[string, number][]> {
  const params = new URLSearchParams({ beer, pintCell: cell });
  const response = await fetch(`/api/map-search?${params}`, { signal });
  if (!response.ok) throw new Error("Local beer prices unavailable");
  const { pints } = await response.json();
  if (!Array.isArray(pints) || !pints.every((entry) => Array.isArray(entry) && typeof entry[0] === "string" &&
    Number.isSafeInteger(entry[1]) && entry[1] > 0)) throw new Error("Invalid pint prices");
  return pints;
}

export function useLocalBeerPrices(beer: string | undefined, rows?: readonly UkBasePubListRow[]) {
  const cells = beer && rows ? [...new Set(rows.map(({ pub }) => localBeerCell(pub)))].sort().join(",") : "";
  const key = beer && cells ? beer + ":" + cells : "";
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    if (!key || !beer) return;
    const controller = new AbortController();
    const signal = compositeActionSignal([controller.signal, AbortSignal.timeout(8000)]);
    const settle = (prices: Prices | null) => {
      if (!controller.signal.aborted) setAnswer({ key, attempt, prices });
    };
    void Promise.all(cells.split(",").map((cell) => readCell(beer, cell, signal)))
      .then((parts) => settle(new Map(parts.flat())), () => settle(null));
    return () => controller.abort();
  }, [beer, cells, key, attempt]);
  const current = key && answer?.key === key && answer.attempt === attempt ? answer : null;
  return {
    prices: current?.prices,
    waiting: Boolean(key) && !current,
    retry: current?.prices === null ? () => setAttempt((n) => n + 1) : undefined,
  };
}

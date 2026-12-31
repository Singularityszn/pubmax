import { useEffect, useMemo, useState } from "react";

import { compositeActionSignal } from "@/lib/authedFetch";
import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/bundleDrinkFields";
import { localBeerCell } from "@/lib/localBeerCell";
import { formatMoneyPence, poundFigureFor } from "@/lib/formatGbp";
import { searchBudgetPence, type localPriceSearch, type SearchPriceLimit } from "@/lib/mapSearchView";
import { basePintPrices, onlyEuroPubs, type SelectedBasePub, type UkBasePubListModel, type UkBasePubListRow } from "@/lib/mapVenueList";
import { isPrintedPintSize } from "@/lib/priceRowEligibility.mjs";
import { discardBody } from "@/lib/responseBody";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";

type Prices = ReadonlyMap<string, number>;
type BeerCell = { pints: [string, number][]; servings: [string, string][]; labels: [string, string][] };
type Answer = {
  key: string;
  attempt: number;
  prices: Prices | null;
  servings: ReadonlyMap<string, string>;
  labels: ReadonlyMap<string, string>;
};

async function readCell(beer: string, cell: string, signal: AbortSignal): Promise<BeerCell> {
  const params = new URLSearchParams({ beer, pintCell: cell });
  const response = await fetch(`/api/map-search?${params}`, { signal });
  if (!response.ok) {
    discardBody(response);
    throw new Error("Local beer prices unavailable");
  }
  const { pints, servings = [], labels = [] } = await response.json();
  if (!Array.isArray(pints) || !pints.every((entry) => Array.isArray(entry) && typeof entry[0] === "string" &&
    Number.isSafeInteger(entry[1]) && entry[1] > 0)) throw new Error("Invalid pint prices");
  if (!Array.isArray(servings) || !servings.every((row) => Array.isArray(row) && row.length === 2 &&
    typeof row[0] === "string" && (row[1] === "Pint (assumed)" || isPrintedPintSize(row[1])))) {
    throw new Error("Invalid pint serving information");
  }
  if (!Array.isArray(labels) || !labels.every((row) => Array.isArray(row) && row.length === 2 &&
    typeof row[0] === "string" && typeof row[1] === "string" && row[1].trim() &&
    row[1].length <= UK_PRICE_BUNDLE_DRINK_LABEL_MAX)) throw new Error("Invalid pint name");
  return { pints, servings, labels };
}

function useBeerCells(beer: string | undefined, rows?: readonly UkBasePubListRow[]) {
  const cells = beer && rows ? [...new Set(rows.map(({ pub }) => localBeerCell(pub)))].sort().join(",") : "";
  const key = beer && cells ? beer + ":" + cells : "";
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    if (!key || !beer) return;
    const controller = new AbortController();
    const signal = compositeActionSignal([controller.signal, AbortSignal.timeout(8000)]);
    const settle = (parts: BeerCell[] | null) => {
      if (controller.signal.aborted) return;
      const prices = parts ? new Map(parts.flatMap((part) => part.pints)) : null;
      const servings = new Map(parts?.flatMap((part) => part.servings));
      const labels = new Map(parts?.flatMap((part) => part.labels));
      setAnswer({ key, attempt, prices, servings, labels });
    };
    void Promise.all(cells.split(",").map((cell) => readCell(beer, cell, signal)))
      .then(settle, () => settle(null));
    return () => controller.abort();
  }, [beer, cells, key, attempt]);
  const current = key && answer?.key === key && answer.attempt === attempt ? answer : null;
  return {
    prices: current?.prices,
    servings: current?.servings,
    labels: current?.labels,
    waiting: Boolean(key) && !current,
    retry: current?.prices === null ? () => setAttempt((n) => n + 1) : undefined,
  };
}

const NO_MATCHES: Prices = new Map();

function matchingPubs(base: UkBasePubListModel, prices: Prices | undefined) {
  if (!prices) return base;
  const rows = base.rows.flatMap((row) => {
    const amount = prices.get(row.id);
    return amount === undefined ? [] : [{
      ...row, priceLabel: formatMoneyPence(amount, row.pub.currency ?? "GBP"),
      rankGbp: poundFigureFor(row.id, amount / 100),
    }];
  });
  return { rows, total: rows.length, shown: rows.length, truncated: false };
}

export function useLocalBeerPrices(
  request: ReturnType<typeof localPriceSearch<UkBasePubListRow>>,
  base: UkBasePubListModel, status: UkBaseStreamStatus,
  limit: SearchPriceLimit | null, budget: number | null,
) {
  const beer = request?.beer;
  const answer = useBeerCells(status === "ready" ? beer?.id : undefined, request?.rows);
  const pounds = searchBudgetPence(limit, budget);
  const euro = request?.euroLimit;
  const currency = euro || (pounds === null && request && onlyEuroPubs(request.rows)) ? "EUR" : "GBP";
  const cap = euro ? euro.cents - (euro.kind === "under" ? 1 : 0) : pounds;
  const conflict = Boolean(euro && pounds !== null);
  const prices = useMemo(() => {
    if (!request) return undefined;
    if (conflict) return NO_MATCHES;
    if (!beer) return basePintPrices(request.rows, cap, currency);
    return answer.prices ? basePintPrices(request.rows, cap, currency, answer.prices) : NO_MATCHES;
  }, [answer.prices, beer, cap, conflict, currency, request]);
  const model = useMemo(() => matchingPubs(base, prices), [base, prices]);
  function selected(pub: UkBasePub): SelectedBasePub {
    if (!beer) return pub;
    const amount = prices?.get(pub.id);
    const priceLabel = amount !== undefined ? formatMoneyPence(amount, pub.currency ?? "GBP") : null;
    const pending = status === "loading" || answer.waiting;
    const message = pending ? "Checking prices…" : answer.retry ? "Couldn't load prices" : "No matching price";
    const serving = amount !== undefined ? answer.servings?.get(pub.id) : undefined;
    const label = amount !== undefined ? answer.labels?.get(pub.id) ?? beer.label : beer.label;
    return { ...pub, searchedPint: { label, priceLabel, pending, message, serving } };
  }
  return { ...answer, prices, model, selected };
}

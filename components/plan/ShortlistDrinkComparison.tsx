"use client";

import { useEffect, useState, type ReactNode } from "react";
import { beerPintServing } from "@/lib/beerPintServing";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { categoryLabel } from "@/lib/drinks";
import { comparisonMoney } from "@/lib/pubComparisonPresentation";
import { shortlistOptionView, type ShortlistOption } from "@/lib/planShortlist";
import { PUB_COMPARISON_MAX_QUANTITY, comparisonDrinkKey, comparisonEvidenceEligible, type PubComparisonDrink, type PubComparisonResponse } from "@/lib/pubComparison";
import { fetchPubComparison, usePubComparisonCatalogue } from "@/lib/usePubComparisonCatalogue";

type Selection = { venueKey: string; drink: PubComparisonDrink };
type Result = { selection: Selection; answer?: PubComparisonResponse; error?: string };
type Props = {
  options: ShortlistOption[];
  children?: (priceFor: (venueId: string) => ReactNode, labelFor: (option: ShortlistOption) => string) => ReactNode;
};

function useDrinkPrices(selection: Selection | null) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    if (!selection) return;
    const controller = new AbortController();
    const { category, drinkLabel, serving } = selection.drink;
    void fetchPubComparison({
      venueIds: selection.venueKey.split(","), order: [{ category, drinkLabel, serving, quantity: 1 }],
    }, controller.signal).then((answer) => {
      if (!controller.signal.aborted) setResult({ selection, answer });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setResult({
        selection, error: offlineOrMessage(cause instanceof Error ? cause.message : "Could not read the prices."),
      });
    });
    return () => controller.abort();
  }, [selection]);
  return result?.selection === selection ? result : null;
}

export default function ShortlistDrinkComparison({ options, children }: Props) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Selection | null>(null);
  const venueKey = options.map((option) => option.venueId).join(",");
  const selection = options.length > 1 && (children || open) && choice?.venueKey === venueKey ? choice : null;
  const result = useDrinkPrices(selection);
  const names = options.map((option) => shortlistOptionView(option).listedPint?.pintName?.trim().toLowerCase());
  const different = new Set(names.filter(Boolean)).size > 1;
  const rows = result?.answer?.venues.map((venue) => {
    const item = venue.items[0];
    const evidence = item?.status === "matched" && item.evidence?.serving
      && comparisonEvidenceEligible(item.evidence) && selection
      && comparisonDrinkKey({ ...item.evidence, serving: item.evidence.serving }) === comparisonDrinkKey(selection.drink) ? item.evidence : null;
    return { venue, evidence };
  });
  const prices = options.map(({ venueId }) => rows?.find(({ venue }) => venue.id === venueId)?.evidence?.pricePence);
  const known = prices.filter((price): price is number => price !== undefined);
  const complete = known.length === options.length && known.length > 1;
  // The host table can mark the lowest known entry. A vote card must not declare a winner from a partial set.
  const lowest = complete || (!children && known.length >= 2) ? Math.min(...known) : null;
  const tied = known.filter((price) => price === lowest).length > 1;

  function labelFor(option: ShortlistOption) {
    const duplicates = options.filter((entry) => entry.venueName === option.venueName);
    if (duplicates.length < 2) return option.venueName;
    const venue = rows?.find((row) => row.venue.id === option.venueId)?.venue;
    const location = venue?.address || venue?.borough;
    return [option.venueName, duplicates.indexOf(option) + 1, location].filter(Boolean).join(" · ");
  }

  function priceFor(venueId: string) {
    if (!selection) return null;
    const price = rows?.find(({ venue }) => venue.id === venueId)?.evidence?.pricePence;
    const { category, serving, drinkLabel } = selection.drink;
    const badge = price === undefined ? null : beerPintServing(category, serving, drinkLabel)
      ? <PintPriceBadge priceGbp={price / 100} venueId={venueId} place={options.find((option) => option.venueId === venueId)} />
      : <PriceBadge>{comparisonMoney(price, venueId)}</PriceBadge>;
    return <div className="shortlistComparison__price">
      {badge ?? (result ? "Unknown" : "Checking…")}
      <span>{selection.drink.drinkLabel} · {selection.drink.serving}</span>
      {price === lowest ? <strong>{tied ? "Joint lowest" : "Lowest"}</strong> : null}
    </div>;
  }

  return <>
    {options.length > 1 ? <details className="shortlistComparison" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open && !children) setChoice(null);
    }}>
      <summary>{children && selection
        ? `${selection.drink.drinkLabel} · ${selection.drink.serving} · Change drink`
        : children && different ? "Different pints shown. Compare the same drink" : "Compare drink prices"}</summary>
      {open || selection ? <DrinkPicker key={venueKey} venueKey={venueKey} selected={selection?.drink.key ?? ""}
        onSelect={(drink) => {
          setChoice(drink ? { venueKey, drink } : null);
        }} /> : null}
      {selection && result?.error ? <div role="alert"><p>{result.error}</p>
        <Button type="button" variant="secondary" onClick={() => setChoice({ ...selection })}>Retry prices</Button>
      </div> : null}
      {selection && !result?.error && options[0] ? <RoundDifference key={selection.drink.key} prices={prices}
        venueId={options[0].venueId}
        labels={options.map(labelFor)} loading={!rows} /> : null}
      {selection && rows && !children ? <table className="shortlistComparison__prices">
        <caption className="sr-only">{selection.drink.drinkLabel}, {selection.drink.serving}</caption>
        <thead><tr><th scope="col">Pub</th><th scope="col">Price</th></tr></thead>
        <tbody>{rows.map(({ venue, evidence }) => {
          const duplicateName = rows.some((other) => other.venue.id !== venue.id && other.venue.name === venue.name);
          return <tr key={venue.id}>
            <th scope="row">{venue.name}
              {duplicateName ? <small>{venue.address || venue.borough}</small> : null}
            </th>
            <td>{evidence ? <><strong>{comparisonMoney(evidence.pricePence, venue.id)}</strong>
              {evidence.pricePence === lowest ? <small>{tied ? "Joint lowest" : "Lowest"}{!complete ? " listed" : null}</small> : null}
            </> : "Unknown"}</td>
          </tr>;
        })}</tbody>
      </table> : null}
    </details> : null}
    {children?.(priceFor, labelFor)}
  </>;
}

function RoundDifference({ prices, labels, loading, venueId }: {
  venueId: string;
  prices: (number | undefined)[]; labels: string[]; loading: boolean;
}) {
  const [quantity, setQuantity] = useState(1);
  const [a, b] = prices;
  // The comparison reader only accepts pubs in the same currency.
  const roundCost = (price: number) => comparisonMoney(price * quantity, venueId);
  const message = loading ? "Loading prices…" : prices.includes(undefined) ? "Some prices are unknown for this serving." : null;
  if (prices.length !== 2) return message ? <p role="status">{message}</p> : null;
  return <div className="shortlistComparison__round">
    <label>Drinks
      <select value={quantity} onChange={(event) => setQuantity(Number(event.target.value))}>
        {Array.from({ length: PUB_COMPARISON_MAX_QUANTITY }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select>
    </label>
    <p role="status">{a === undefined || b === undefined ? message : <>
      {a === b ? "Same price at both pubs." : <>
        <strong>{labels[a < b ? 0 : 1]}</strong> costs {roundCost(Math.abs(a - b))} less.
      </>}
      <span>{roundCost(a)} vs {roundCost(b)}</span>
    </>}</p>
  </div>;
}

function DrinkPicker({ venueKey, selected, onSelect }: {
  venueKey: string; selected: string; onSelect: (drink: PubComparisonDrink | undefined) => void;
}) {
  const { catalogue, error, retry } = usePubComparisonCatalogue(venueKey);
  if (error) return <div role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={retry}>Retry listed drinks</Button></div>;
  if (!catalogue) return <p role="status">Loading listed drinks…</p>;
  return <div className="planShortlist__fields">
    {catalogue.coverage === "partial" ? <p role="status">Some price records could not be read. <button type="button" onClick={() => { onSelect(undefined); retry(); }}>Try again</button></p> : null}
    {catalogue.drinks.length ? (
      <label>Drink and serving
        <select value={selected} onChange={(event) => onSelect(catalogue.drinks.find((choice) => choice.key === event.target.value))}>
          <option value="">Choose a drink</option>
          {catalogue.drinks.map((choice) => <option key={choice.key} value={choice.key}>
            {choice.drinkLabel} · {choice.serving} · {categoryLabel(choice.category)}
          </option>)}
        </select>
      </label>
    ) : <p>{catalogue.coverage === "partial" ? "Prices unknown for these pubs." : "Prices unknown. No drinks with a stated serving are listed for these pubs."}</p>}
  </div>;
}

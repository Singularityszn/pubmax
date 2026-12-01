"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { categoryLabel } from "@/lib/drinks";
import { formatPence } from "@/lib/formatGbp";
import type { ShortlistOption } from "@/lib/planShortlist";
import { comparisonEvidenceEligible, type PubComparisonDrink, type PubComparisonResponse } from "@/lib/pubComparison";
import { safePriceSourceHref } from "@/lib/priceSourceLink";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { useLiveClock } from "@/lib/useLiveClock";
import { fetchPubComparison, usePubComparisonCatalogue } from "@/lib/usePubComparisonCatalogue";

export default function ShortlistDrinkComparison({ options }: { options: ShortlistOption[] }) {
  const [open, setOpen] = useState(false);
  if (options.length < 2) return null;
  const venueKey = options.map((option) => option.venueId).join(",");
  return <details className="shortlistComparison" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Compare drink prices</summary>
    {open ? <DrinkPicker key={venueKey} venueKey={venueKey} /> : null}
  </details>;
}

function DrinkPicker({ venueKey }: { venueKey: string }) {
  const { catalogue, error, retry } = usePubComparisonCatalogue(venueKey);
  const [selected, setSelected] = useState("");
  if (error) return <div role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={retry}>Retry listed drinks</Button></div>;
  if (!catalogue) return <p role="status">Loading listed drinks…</p>;
  const drink = catalogue.drinks.find((choice) => choice.key === selected);
  return <div className="planShortlist__fields">
    {catalogue.coverage === "partial" ? <p role="status">Some price records could not be read. <button type="button" onClick={retry}>Try again</button></p> : null}
    {catalogue.drinks.length ? (
      <label>Drink and serving
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose a drink</option>
          {catalogue.drinks.map((choice) => <option key={choice.key} value={choice.key}>
            {choice.drinkLabel} · {choice.serving} · {categoryLabel(choice.category)}
          </option>)}
        </select>
      </label>
    ) : <p>{catalogue.coverage === "partial" ? "Prices unknown for these pubs." : "Prices unknown. No drinks with a stated serving are listed for these pubs."}</p>}
    {drink ? <DrinkPrices key={drink.key} venueKey={venueKey} drink={drink} /> : null}
  </div>;
}

function DrinkPrices({ venueKey, drink }: { venueKey: string; drink: PubComparisonDrink }) {
  const [answer, setAnswer] = useState<PubComparisonResponse | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { category, drinkLabel, serving } = drink;
  const now = useLiveClock(60_000);
  useEffect(() => {
    const controller = new AbortController();
    void fetchPubComparison({
      venueIds: venueKey.split(","), order: [{ category, drinkLabel, serving, quantity: 1 }],
    }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setAnswer(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(offlineOrMessage(cause instanceof Error ? cause.message : "Could not read the prices."));
    });
    return () => controller.abort();
  }, [venueKey, category, drinkLabel, serving, attempt]);
  if (error) return <div role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={() => {
    setError("");
    setAttempt((value) => value + 1);
  }}>Retry prices</Button></div>;
  if (!answer) return <p role="status">Checking prices…</p>;
  const rows = answer.venues.map((venue) => {
    const item = venue.items[0];
    const evidence = item?.status === "matched" && item.evidence && (!now || comparisonEvidenceEligible(item.evidence, now.getTime())) ? item.evidence : null;
    return { venue, evidence };
  });
  const known = rows.flatMap(({ evidence }) => evidence ? [evidence.pricePence] : []);
  const lowest = known.length >= 2 ? Math.min(...known) : null;
  const tied = known.filter((price) => price === lowest).length > 1;
  return <table className="shortlistComparison__prices">
    <caption className="sr-only">{drinkLabel}, {serving}</caption>
    <thead><tr><th scope="col">Pub</th><th scope="col">Listed price</th></tr></thead>
    <tbody>{rows.map(({ venue, evidence }) => {
      const href = safePriceSourceHref(evidence?.sourceUrl);
      const duplicateName = rows.some((other) => other.venue.id !== venue.id && other.venue.name === venue.name);
      return <tr key={venue.id}>
        <th scope="row">{venue.name}
          {duplicateName ? <small>{venue.address || venue.borough}</small> : null}
          {evidence && href && evidence.date ? <small>
            {evidence.publisher ? null : <>Publisher not recorded. </>}
            <a href={href} target="_blank" rel="noopener noreferrer">{evidence.publisher || "Read source"}</a>
            {" · Read "}<time dateTime={evidence.date}>{formatObservedDate(new Date(evidence.date))}</time>
          </small> : null}
        </th>
        <td>{evidence ? <><strong>{formatPence(evidence.pricePence)}</strong>
          {evidence.pricePence === lowest ? <small>{tied ? "Joint lowest listed" : "Lowest listed"}</small> : null}
        </> : "Unknown"}</td>
      </tr>;
    })}</tbody>
  </table>;
}

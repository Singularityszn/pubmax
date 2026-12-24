import { Plus, Search } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { isSearchablePlanQuery, searchPlanVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";

export default function PlanOwnCrawlSearch({
  pubs,
  selected,
  lastStop,
  indexStatus,
  onRetry,
  onPick,
  replacing,
  starting = false,
  onCancel,
}: {
  pubs: readonly PlanVenueOption[];
  selected: ReadonlySet<string>;
  lastStop?: PlanVenueOption;
  indexStatus: "reading" | "read" | "failed";
  onRetry: () => void;
  onPick: (pub: PlanVenueOption) => void;
  replacing?: string;
  /** The search picks the first pub of a new plan. */
  starting?: boolean;
  onCancel?: () => void;
}) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const matches = searchPlanVenueOptions(pubs, query, selected, lastStop);

  return (
    <section className="planOwnCrawl__search" aria-label={replacing ? `Replace ${replacing}` : starting ? "Pubs" : "Add pubs"}>
      <label htmlFor={inputId}>{replacing ? "Find a replacement pub" : "Find a pub"}</label>
      <div className="planOwnCrawl__searchField">
        <Search size={20} aria-hidden="true" />
        <input
          id={inputId}
          type="search"
          autoComplete="off"
          maxLength={120}
          placeholder="Pub name or area"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
        />
      </div>
      {onCancel ? <Button type="button" variant="secondary" onClick={onCancel}>Cancel swap</Button> : null}
      {indexStatus === "failed" ? (
        <div role="alert">
          <p>Couldn&rsquo;t load pubs.</p>
          <Button type="button" variant="secondary" onClick={onRetry}>Try again</Button>
        </div>
      ) : isSearchablePlanQuery(query) ? (
        <p className="planOwnCrawl__searchStatus" role="status">
          {indexStatus === "reading" ? "Loading pubs…" : matches.length === 0 ? "No pubs found." : null}
        </p>
      ) : null}
      {matches.length > 0 ? (
        <ul className="planOwnCrawl__matches" aria-label="Pub search results">
          {matches.map((pub) => (
            <li key={pub.id}>
              <button
                type="button"
                aria-label={replacing ? `Swap to ${pub.name}` : starting ? `Start at ${pub.name}` : `Add ${pub.name}`}
                aria-describedby={pub.address || pub.locality || pub.borough ? `plan-pub-address-${pub.id}` : undefined}
                onClick={() => { onPick(pub); setQuery(""); }}
              >
                <span>
                  <strong>{pub.name}</strong>
                  <small id={`plan-pub-address-${pub.id}`}>{pub.address ?? pub.locality ?? pub.borough}</small>
                </span>
                {starting ? null : <Plus size={20} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

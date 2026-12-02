import { Plus, Search } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { searchPlanVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";
import { normalizeSearchText } from "@/lib/textSlug";

export default function PlanOwnCrawlSearch({
  pubs,
  selected,
  lastStop,
  indexStatus,
  onRetry,
  onPick,
}: {
  pubs: readonly PlanVenueOption[];
  selected: ReadonlySet<string>;
  lastStop?: PlanVenueOption;
  indexStatus: "reading" | "read" | "failed";
  onRetry: () => void;
  onPick: (pub: PlanVenueOption) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = searchPlanVenueOptions(pubs, query, selected, lastStop);

  return (
    <section className="planOwnCrawl__search" aria-label="Add pubs">
      <label htmlFor="plan-own-crawl-search">Find a pub</label>
      <div className="planOwnCrawl__searchField">
        <Search size={20} aria-hidden="true" />
        <input
          id="plan-own-crawl-search"
          type="search"
          autoComplete="off"
          maxLength={120}
          placeholder="Pub name or area"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
        />
      </div>
      {indexStatus === "failed" ? (
        <div role="alert">
          <p>The pub list did not load.</p>
          <Button type="button" variant="secondary" onClick={onRetry}>Try again</Button>
        </div>
      ) : normalizeSearchText(query).length >= 2 ? (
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
                aria-label={`Add ${pub.name}`}
                aria-describedby={pub.address || pub.locality || pub.borough ? `plan-pub-address-${pub.id}` : undefined}
                onClick={() => { onPick(pub); setQuery(""); }}
              >
                <span>
                  <strong>{pub.name}</strong>
                  <small id={`plan-pub-address-${pub.id}`}>{pub.address ?? pub.locality ?? pub.borough}</small>
                </span>
                <Plus size={20} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

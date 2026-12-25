"use client";

import { Beer as Pint } from "lucide-react";
import type { Beer } from "@/lib/beers";

export function mapSearchFieldPlaceholder(placeholder: string, pints: boolean): string {
  if (!pints) return placeholder;
  return placeholder === "Search" ? "Pub, area or drink" : "Search London pubs, areas or drinks";
}

export default function MapSearchDrinkSuggestions({ drinks, heading, optionId, active, highlight, onPick }: {
  drinks: Beer[];
  heading?: string;
  optionId: (index: number) => string;
  active: number;
  highlight: (index: number) => void;
  onPick: (beer: Beer) => void;
}) {
  if (!drinks.length) return heading ? <p className="mapSearchSuggestEmpty" role="status">{heading}</p> : null;
  return (
    <div className="mapSearchSuggestGroup" role="group" aria-label="Pints">
      <p className="mapSearchSuggestGroupHead"><span>{heading ?? "Pints"}</span></p>
      {drinks.map((beer, index) => (
        <div
          key={beer.id}
          id={optionId(index)}
          role="option"
          aria-selected={active === index}
          className={`mapSearchSuggestRow${active === index ? " isActive" : ""}`}
          onMouseDown={(event) => event.preventDefault()}
          onPointerEnter={() => highlight(index)}
          onClick={() => onPick(beer)}
        >
          <span className="mapSearchSuggestRowMain">
            <Pint size={16} aria-hidden="true" className="mapSearchSuggestRowIcon" />
            <span className="mapSearchSuggestRowName">{beer.label}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

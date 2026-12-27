"use client";

import { Beer, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { BEERS } from "@/lib/beers";
import { formatAbv } from "@/lib/drinks";

import "./favoritePintPicker.css";

// The pint-brand refinement and the saved usual, as two separate choices.
//
// Which DRINK the map is under is a lane (DrinkLanePicker). Brand belongs here
// because only beer has one. Comparing a beer is a view. Saving a usual is a
// deliberate write to the existing favourite store. A shared link or a search
// may change the view. They never write that store.

type FavoritePintPickerProps = {
  value: string | null;
  onChange: (beerId: string | null) => void;
  drinkBrand: string;
  onDrinkBrandChange: (drinkBrand: string) => void;
};

function beerLabel(beerId: string | null): string | null {
  if (!beerId) return null;
  return BEERS.find((beer) => beer.id === beerId)?.label ?? null;
}

export default function FavoritePintPicker({
  value: saved,
  onChange,
  drinkBrand,
  onDrinkBrandChange,
}: FavoritePintPickerProps) {
  const savedLabel = beerLabel(saved);
  const currentLabel = beerLabel(drinkBrand);
  const usualInView = Boolean(saved && drinkBrand === saved);

  return (
    <div className="favoritePintPicker">
      <label className="favoritePintControl">
        <Beer size={16} className="favoritePintBeerIcon" aria-hidden />
        <span className="favoritePintCompareLabel">Compare</span>
        <select
          aria-label="Compare a pint"
          value={drinkBrand}
          className="favoritePintSelect"
          onChange={(event) => onDrinkBrandChange(event.target.value)}
        >
          <option value="">Any pint</option>
          {BEERS.map((beer) => {
            const abv = formatAbv(beer.abv);
            return (
              <option key={beer.id} value={beer.id}>
                {abv ? `${beer.label} · ${abv}` : beer.label}
              </option>
            );
          })}
        </select>
        <ChevronDown size={16} aria-hidden />
      </label>
      <div className="favoritePintUsual" role="group" aria-label="Usual pint">
        {savedLabel && saved ? (
          <>
            <span className="favoritePintUsualLabel">Usual pint</span>
            <Chip variant="usual" aria-pressed={usualInView} onClick={() => onDrinkBrandChange(saved)}>
              {savedLabel}
            </Chip>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                onChange(null);
                if (usualInView) onDrinkBrandChange("");
              }}
            >
              Clear usual
            </Button>
          </>
        ) : null}
        {currentLabel && !usualInView ? (
          <Button type="button" variant="secondary" onClick={() => onChange(drinkBrand)}>
            Save {currentLabel} as usual
          </Button>
        ) : null}
        {!currentLabel && !savedLabel ? (
          <p className="favoritePintUsualEmpty">Choose a beer to save it as your usual.</p>
        ) : null}
      </div>
    </div>
  );
}

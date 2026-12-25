"use client";

import { Beer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { BEERS } from "@/lib/beers";
import { formatAbv } from "@/lib/drinks";
import { getFavoritePint } from "@/lib/favoritePint";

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
  compare?: boolean;
};

const CLEAR_VALUE = "";

function beerLabel(beerId: string | null): string | null {
  if (!beerId) return null;
  return BEERS.find((beer) => beer.id === beerId)?.label ?? null;
}

export default function FavoritePintPicker({
  value,
  onChange,
  drinkBrand,
  onDrinkBrandChange,
  compare = true,
}: FavoritePintPickerProps) {
  const saved = value ?? getFavoritePint();
  const savedLabel = beerLabel(saved);
  const currentBeer = drinkBrand || value || "";
  const currentLabel = beerLabel(currentBeer);
  const canSave = Boolean(currentBeer && currentBeer !== saved);
  const usualInView = Boolean(saved && value === saved && (!drinkBrand || drinkBrand === saved));

  return (
    <div className="favoritePintPicker">
      <div className="favoritePintUsual" role="group" aria-label="Usual pint">
        <span className="favoritePintUsualLabel">Usual pint</span>
        {savedLabel ? (
          <Chip
            variant="usual"
            aria-pressed={usualInView}
            onClick={() => {
              onChange(saved);
              onDrinkBrandChange(saved ?? "");
            }}
          >
            {savedLabel}
          </Chip>
        ) : (
          <p className="favoritePintUsualEmpty">No usual pint yet. Compare one, then save it.</p>
        )}
        <div className="favoritePintActions">
          {canSave && currentLabel ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => onChange(currentBeer)}>
              Save {currentLabel} as usual
            </Button>
          ) : null}
          {saved ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange(null);
                if (drinkBrand && drinkBrand === saved) onDrinkBrandChange("");
              }}
            >
              Clear usual
            </Button>
          ) : null}
        </div>
      </div>
      {compare ? (
        <label className="favoritePintControl">
          <Beer size={16} className="favoritePintBeerIcon" aria-hidden />
          <span className="favoritePintCompareLabel">Compare</span>
          <select
            aria-label="Favourite pint or beer brand"
            value={drinkBrand || CLEAR_VALUE}
            className="favoritePintSelect"
            onChange={(event) => {
              onDrinkBrandChange(event.target.value);
            }}
          >
            <option value={CLEAR_VALUE}>Any pint</option>
            {BEERS.map((beer) => {
              const abv = formatAbv(beer.abv);
              return (
                <option key={beer.id} value={beer.id}>
                  {abv ? `${beer.label} · ${abv}` : beer.label}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}
    </div>
  );
}

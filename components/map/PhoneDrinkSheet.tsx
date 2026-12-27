"use client";

import type { ComponentProps, ReactNode } from "react";

import DrinkLanePicker from "@/components/map/DrinkLanePicker";
import FavoritePintPicker from "@/components/map/FavoritePintPicker";
import SpoonsValueLensControl from "@/components/map/SpoonsValueLensControl";
import { Chip } from "@/components/ui/chip";
import { DRINK_BRANDS } from "@/lib/drinkBrands";
import type { Filters } from "@/lib/venues";

/** The phone's drink sheet: a kind of drink, one named beer, or the Spoons value view. */
export default function PhoneDrinkSheet({
  clear,
  picker,
  namesBeers,
  filters,
  onBrand,
  spoons,
  favoritePint,
  onFavoritePintChange,
}: {
  clear: ReactNode;
  picker: Omit<ComponentProps<typeof DrinkLanePicker>, "variant">;
  /** Whether this city's record prices one beer at a time. */
  namesBeers: boolean;
  filters: Filters;
  onBrand: (brandId: string) => void;
  spoons: Pick<ComponentProps<typeof SpoonsValueLensControl>, "on" | "state" | "onChange">;
  favoritePint: string | null;
  onFavoritePintChange: (beerId: string | null) => void;
}) {
  const pintLane = picker.lane === "beer";
  return (
    <>
      {clear}
      <DrinkLanePicker {...picker} pintBrand={namesBeers ? filters.drinkBrand : undefined} variant="sheet" />
      {pintLane && namesBeers ? (
        <FavoritePintPicker
          value={favoritePint}
          onChange={onFavoritePintChange}
          drinkBrand={filters.drinkBrand}
          onDrinkBrandChange={onBrand}
        />
      ) : null}
      {pintLane && namesBeers ? (
        <div className="phoneDrinkBeers" role="group" aria-label="Compare one beer">
          <h3>Compare one beer</h3>
          {DRINK_BRANDS.beer.filter((beer) => beer.id !== "guinness").map((beer) => (
            <Chip key={beer.id} aria-pressed={filters.drinkBrand === beer.id}
              onClick={() => onBrand(filters.drinkBrand === beer.id ? "" : beer.id)}>{beer.label}</Chip>
          ))}
        </div>
      ) : null}
      <SpoonsValueLensControl {...spoons} variant="sheet" />
    </>
  );
}

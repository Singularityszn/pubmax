"use client";

import { PawPrint } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import type { ComponentProps } from "react";
import MobilePriceChoices from "@/components/map/MobilePriceChoices";
import VenueFeatureFilters from "@/components/map/VenueFeatureFilters";

type Props = ComponentProps<typeof MobilePriceChoices> & {
  venueFeatures: ComponentProps<typeof VenueFeatureFilters>;
};

export default function MobileMapFilters({ venueFeatures, children, ...props }: Props) {
  const { filters, onChange } = venueFeatures;
  return (
    <MobilePriceChoices {...props} drinkControl={<>
      {props.drinkControl}
      <Chip aria-pressed={Boolean(filters.requireDogFriendly)}
        onClick={() => onChange({ ...filters, requireDogFriendly: !filters.requireDogFriendly })}>
        <PawPrint size={16} aria-hidden="true" /> Dogs welcome
      </Chip>
    </>}>
      <VenueFeatureFilters {...venueFeatures} dogInQuickFilters />
      {children}
    </MobilePriceChoices>
  );
}

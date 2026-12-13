"use client";

import { useMemo, type ComponentProps } from "react";
import MapVenueList from "@/components/map/MapVenueList";
import { buildMapVenueListModel, closedMapVenueListModel } from "@/lib/mapVenueList";
import { buildPhoneMapVenueListModel, type PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";

export default function MapVenueListLoader({ input, ...props }: Omit<ComponentProps<typeof MapVenueList>, "model"> & {
  input: PhoneMapVenueListInput;
}) {
  const { open, phone } = props;
  const model = useMemo(() => {
    const modelInput = input.slice(0, 10) as Parameters<typeof buildMapVenueListModel>;
    return !open ? closedMapVenueListModel(input[0].length)
      : phone ? buildPhoneMapVenueListModel(...modelInput, input[10]) : buildMapVenueListModel(...modelInput);
  }, [input, open, phone]);
  return <MapVenueList {...props} model={model} priceFalls={input[7] ?? null} />;
}

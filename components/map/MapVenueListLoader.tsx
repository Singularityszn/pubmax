"use client";

import { useMemo, type ComponentProps } from "react";
import MapVenueList from "@/components/map/MapVenueList";
import { buildMapVenueListModel, closedMapVenueListModel } from "@/lib/mapVenueList";
import { buildPhoneMapVenueListModel, withCoffeePilotRows, type PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";

export default function MapVenueListLoader({ input, ...props }: Omit<ComponentProps<typeof MapVenueList>, "model"> & {
  input: PhoneMapVenueListInput;
}) {
  const { open, phone } = props;
  const model = useMemo(() => {
    const modelInput = input.slice(0, 10) as Parameters<typeof buildMapVenueListModel>;
    if (!open) return closedMapVenueListModel(input[0].length + (input[11]?.length ?? 0));
    const model = phone ? buildPhoneMapVenueListModel(...modelInput, input[10]) : buildMapVenueListModel(...modelInput);
    return withCoffeePilotRows(model, input[11], input[1], !(phone && input[10]) && input[6] !== "cheapest");
  }, [input, open, phone]);
  return <MapVenueList {...props} model={model} priceFalls={input[7] ?? null} />;
}

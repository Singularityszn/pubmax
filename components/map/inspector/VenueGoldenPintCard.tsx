"use client";

import { useMemo } from "react";
import { Star } from "lucide-react";
import { cheapestPintAnswer, cheapestPintLead } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import { livePintsToday, type GoldenPintSignals } from "@/lib/goldenPint";
import { useCheapestPintPack } from "@/lib/useCheapestPintPack";
import { useLondonDay } from "@/lib/useLondonDay";
import type { Venue } from "@/lib/venues";

import "./venueGoldenPintCard.css";

export type GoldenPintInputs = {
  venues: readonly Venue[];
  signals: GoldenPintSignals;
  near: { lat: number; lng: number } | null;
  drink: DrinkCategory;
};

export default function VenueGoldenPintCard({ venueId, cityId, inputs }: {
  venueId: string;
  cityId: CityId;
  inputs: GoldenPintInputs;
}) {
  const day = useLondonDay();
  const pack = useCheapestPintPack(cityId, inputs.drink !== "beer" ? null : inputs.near ? "all" : "top");
  const live = useMemo(() => day ? livePintsToday(inputs.venues, inputs.signals, day) : null, [day, inputs.venues, inputs.signals]);
  if (!pack || !day || inputs.drink !== "beer") return null;
  const answer = cheapestPintAnswer(pack, inputs.near, day, live);
  if (!answer?.golden || answer.row.id !== venueId) return null;
  return (
    <div className="venueGoldenPintCard">
      <strong><Star size={16} aria-hidden="true" /> Today&apos;s Golden Pint</strong>
      <span>{cheapestPintLead(answer, pack.cityName).replace("Golden Pint · ", "")}</span>
    </div>
  );
}

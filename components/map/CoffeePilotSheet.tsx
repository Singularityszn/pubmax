"use client";

import { Coffee, MapPin } from "lucide-react";

import CoffeeChoice from "@/components/map/CoffeeChoice";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import type { CoffeePilotCafe } from "@/lib/coffeePilot";

import "./coffeePilotSheet.css";

export default function CoffeePilotSheet({ cafe, onOpenPub }: { cafe: CoffeePilotCafe; onOpenPub?: (id: string) => void }) {
  return (
    <div className="coffeePilot" data-coffee-pilot-cafe={cafe.id}>
      <div className="coffeePilotHead">
        <span className="coffeePilotTag">
          <Coffee size={14} aria-hidden="true" />
          Coffee prices
        </span>
        <h2 className="coffeePilotName">{cafe.name}</h2>
        {cafe.address ? (
          <p className="coffeePilotAddress">
            <MapPin size={14} aria-hidden="true" />
            {cafe.address}
          </p>
        ) : null}
      </div>

      <CoffeeChoice key={cafe.id} cafe={cafe} onOpenPub={onOpenPub} />

      <p className="coffeePilotSource">
        Cafe location from{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        , ODbL. <DataCreditsLink />
      </p>
    </div>
  );
}

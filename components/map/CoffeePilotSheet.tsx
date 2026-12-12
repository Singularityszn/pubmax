"use client";

import { Coffee, MapPin } from "lucide-react";

import CoffeePintPairings from "@/components/map/CoffeePintPairings";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import PriceBadge from "@/components/PriceBadge";
import {
  coffeePilotDrinkLabel,
  type CoffeePilotCafe,
} from "@/lib/coffeePilot";
import { formatGbp } from "@/lib/formatGbp";

import "./coffeePilotSheet.css";

export default function CoffeePilotSheet({ cafe }: { cafe: CoffeePilotCafe }) {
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

      <ul className="coffeePilotPrices">
        {cafe.prices.map((price) => (
          <li key={price.drink} className="coffeePilotPrice">
            <span className="coffeePilotDrink">{coffeePilotDrinkLabel(price.drink)}</span>
            <PriceBadge className="coffeePilotFigure">{formatGbp(price.priceGbp)}</PriceBadge>
          </li>
        ))}
      </ul>

      <CoffeePintPairings key={cafe.id} cafe={cafe} />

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

"use client";

import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";
import { type SightingDTO } from "@/lib/feedSightings";

import "./feedSightings.css";

// Ambient price sightings on the feed's London tab. These are NOT user drops:
// each is a real price from a NAMED source with a date, grouped under one
// sourced-price heading and styled apart from drinker cards so we never fake
// activity (docs/VOICE.md taste doctrine). Two shapes:
//   - "primary" — the whole surface when no drinker has logged tonight, replacing
//     the dead empty state with honest content;
//   - "strip"   — a quiet strip BELOW real user drops when there are some.
// Placement is decided upstream (lib/feedSightings.ts sightingPlacement).

function SightingRow({ sighting }: { sighting: SightingDTO }) {
  return (
    <Link
      className="feedSighting"
      href={sighting.venueMapUrl}
      aria-label={`${sighting.drink} at ${sighting.priceLabel}, ${sighting.venueName}. Open on the map.`}
    >
      <span className="feedSightingMain" aria-hidden="true">
        <span className="feedSightingDrink">{sighting.drink}</span>
        <PriceBadge variant="current" className="feedSightingPrice">
          {sighting.priceLabel}
        </PriceBadge>
        <span className="feedSightingVenue">{sighting.venueName}</span>

      </span>
    </Link>
  );
}

// One id: the two variants are mutually exclusive branches upstream, so the
// section's accessible name never needs a second one.
const TITLE_ID = "feed-sightings-title";

export default function FeedSightings({
  variant,
  sightings,
}: {
  variant: "primary" | "strip";
  sightings: SightingDTO[];
}) {
  if (sightings.length === 0) return null;

  return (
    <section
      className={`feedSightings ${
        variant === "primary" ? "feedSightingsPrimary" : "feedSightingsStrip"
      }`}
      aria-labelledby={TITLE_ID}
    >
      <h2 className="feedSightingsTitle" id={TITLE_ID}>
        Pint prices
      </h2>
      {variant === "primary" ? (
        <p className="feedSightingsLede">
          No pints logged here yet tonight. Here are the prices we hold.
        </p>
      ) : null}
      <ul className="feedSightingsList">
        {sightings.map((sighting) => (
          <li key={sighting.id}>
            <SightingRow sighting={sighting} />
          </li>
        ))}
      </ul>
      {variant === "primary" ? (
        <Link className="feedSightingsCta" href="/map?log=1">
          Find a pub and drop a pint
        </Link>
      ) : null}
    </section>
  );
}

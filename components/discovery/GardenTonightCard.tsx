"use client";

// Discover beer-garden weather nudge — reads CityMCP London city_status
// weather and, ONLY when lib/gardenWeather says it's decent garden weather,
// surfaces 2-3 open beer-garden pubs from the places search. Honest empty:
// bad weather, missing weather, a stale last-known-good status, night, or zero
// open results → render NOTHING (no fake sunshine, no fabricated pubs).
//
// Fail-soft + React 19 safe, mirroring TonightNearbyLane: fetch failures hide
// the card, state writes are deferred with Promise.resolve().then, and an
// AbortController cancels in-flight requests on unmount.

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, MapPin, Sun } from "lucide-react";

import { cityAwareMapPath } from "@/lib/curatedCrawls";
import {
  gardenWeatherHeadline,
  isGardenWeather,
  type GardenWeatherInput,
} from "@/lib/gardenWeather";
import { loadSurfaceJson, SURFACE_JUST_READ_MS } from "@/lib/surfaceDataCache";
import { daylightForPoint } from "@/lib/weatherDaylight";
import { formatLondonDateTime } from "@/lib/weatherObservationCopy";

import "./gardenTonightCard.css";

type StatusResponse = {
  weather?: GardenWeatherInput | null;
  /** Set when the status is a last-known-good answer rather than a live read. */
  stale?: boolean;
  error?: string;
};

type PlaceRow = {
  id: string;
  name: string;
  area?: string;
  location?: { lat: number; lng: number };
  types?: string[];
  rating?: number;
  priceBand?: string;
  openNow?: boolean;
};

type PlacesResponse = {
  places?: PlaceRow[];
  error?: string;
};

const LONDON_CITY_ID = "london";
const PLACES_QUERY = "beer garden pub";
const MAX_PUBS = 3;
// Rows whose types include any of these count as garden-able pubs. Rows with
// no types at all pass too (the q already biases the search) — but rows typed
// as something else entirely (e.g. a garden centre) are dropped.
const GARDEN_TYPES = new Set(["beer_garden", "brewpub", "pub", "bar"]);

function isGardenPub(row: PlaceRow): boolean {
  if (row.openNow === false) return false;
  if (!Array.isArray(row.types) || row.types.length === 0) return true;
  return row.types.some((t) => GARDEN_TYPES.has(t));
}

function mapHref(row: PlaceRow): Route | null {
  const loc = row.location;
  if (!loc || typeof loc.lat !== "number" || typeof loc.lng !== "number") {
    return null;
  }
  const params = new URLSearchParams({
    lat: loc.lat.toFixed(5),
    lng: loc.lng.toFixed(5),
    zoom: "15",
    q: row.name,
  });
  return cityAwareMapPath(LONDON_CITY_ID, params);
}

// A place with its calculated sunset. The sunset is solar arithmetic for the
// row's own map point on the load-time date. It says nothing about a garden,
// its direction, shade, opening hours or a free seat.
type GardenPub = PlaceRow & { sunsetAt: string | null; sunsetLabel: string | null };

function withSunset(row: PlaceRow, now: Date): GardenPub {
  const daylight = row.location ? daylightForPoint(row.location.lat, row.location.lng, now) : null;
  const label = daylight ? formatLondonDateTime(daylight.sunsetAt) : null;
  return {
    ...row,
    sunsetAt: daylight && label ? daylight.sunsetAt.toISOString() : null,
    sunsetLabel: label,
  };
}

export default function GardenTonightCard() {
  const [headline, setHeadline] = useState<string | null>(null);
  const [pubs, setPubs] = useState<GardenPub[]>([]);
  const [status, setStatus] = useState<"idle" | "ready" | "hidden">("idle");

  useEffect(() => {
    const controller = new AbortController();
    const hide = () => {
      void Promise.resolve().then(() => {
        if (!controller.signal.aborted) setStatus("hidden");
      });
    };
    (async () => {
      const statusBox: { value: StatusResponse | null } = { value: null };
      const statusOutcome = await loadSurfaceJson<StatusResponse>(
        "/api/citymcp/status",
        {
          signal: controller.signal,
          init: { headers: { accept: "application/json" } },
          validate: (body) => Boolean(body && "weather" in body),
          freshForMs: SURFACE_JUST_READ_MS,
        },
        (body) => {
          statusBox.value = body;
        },
      );
      const statusAnswer = statusBox.value;
      if (statusOutcome === "failed" || !statusAnswer || controller.signal.aborted) {
        hide();
        return;
      }
      // A last-known-good sky is not tonight's: no garden claim, no pubs.
      if (statusAnswer.stale === true) {
        hide();
        return;
      }
      const weather = statusAnswer.weather ?? null;
      // Bad weather → hide immediately, without even asking for pubs.
      if (!isGardenWeather(weather)) {
        hide();
        return;
      }
      const line = gardenWeatherHeadline(weather);
      if (!line) {
        hide();
        return;
      }

      const placesBox: { value: PlacesResponse | null } = { value: null };
      const placesOutcome = await loadSurfaceJson<PlacesResponse>(
        `/api/citymcp/places?q=${encodeURIComponent(PLACES_QUERY)}&openNow=true&sort=rating&limit=6`,
        {
          signal: controller.signal,
          init: { headers: { accept: "application/json" } },
          validate: (body) => Array.isArray(body?.places),
        },
        (body) => {
          placesBox.value = body;
        },
      );
      const placesAnswer = placesBox.value;
      if (placesOutcome === "failed" || !placesAnswer || controller.signal.aborted) {
        hide();
        return;
      }
      const rows = Array.isArray(placesAnswer.places)
        ? placesAnswer.places.filter(
            (p) =>
              p &&
              typeof p.id === "string" &&
              typeof p.name === "string" &&
              isGardenPub(p),
          )
        : [];
      const picked = rows.slice(0, MAX_PUBS);
      // Good weather but nothing open → honest empty, render nothing.
      if (picked.length === 0) {
        hide();
        return;
      }

      void Promise.resolve().then(() => {
        if (controller.signal.aborted) return;
        setHeadline(line);
        // One real load-time date for every sunset on this card.
        const now = new Date();
        setPubs(picked.map((pub) => withSunset(pub, now)));
        setStatus("ready");
      });
    })();
    return () => {
      controller.abort();
    };
  }, []);

  if (status !== "ready" || !headline || pubs.length === 0) return null;

  return (
    <section
      className="discoverSection gardenTonightSection"
      aria-labelledby="gardenTonight-title"
    >
      <div className="gardenTonightCard">
        <p className="gardenTonightKicker">
          <Sun size={14} aria-hidden="true" />
          <span>Garden weather</span>
        </p>
        <h2 id="gardenTonight-title" className="gardenTonightHeadline">
          {headline}
        </h2>
        <p className="gardenTonightDek">
          Places to check for an outdoor stop in London.
        </p>
        <ul className="gardenTonightList">
          {pubs.map((pub) => {
            const href = mapHref(pub);
            return (
              <li key={pub.id} className="gardenTonightPub">
                <div className="gardenTonightPubBody">
                  <span className="gardenTonightPubName">{pub.name}</span>
                  <span className="gardenTonightPubMeta">
                    {pub.area ? (
                      <span className="gardenTonightPubArea">
                        <MapPin size={14} aria-hidden="true" />
                        {pub.area}
                      </span>
                    ) : null}
                    {typeof pub.rating === "number" ? (
                      <span className="gardenTonightPubRating">
                        ★ {pub.rating.toFixed(1)}
                      </span>
                    ) : null}
                    {pub.priceBand ? (
                      <span className="gardenTonightPubPrice">
                        {pub.priceBand}
                      </span>
                    ) : null}
                    {pub.sunsetAt && pub.sunsetLabel ? (
                      <span className="gardenTonightPubSunset">
                        Calculated sunset{" "}
                        <time dateTime={pub.sunsetAt}>{pub.sunsetLabel}</time>
                        {" "}London time.
                      </span>
                    ) : null}
                  </span>
                </div>
                {href ? (
                  <Link<string>
                    className="gardenTonightPubLink pressable"
                    href={href}
                    prefetch={false}
                  >
                    Map
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="gardenTonightDek gardenTonightNote">
          {pubs.some((pub) => pub.sunsetAt) ? "Sunset is calculated for each place's map point on the date shown. " : ""}
          The rain chance is a forecast. A garden, its direction, shade, opening hours and free seats are not verified. Weather and places via CityMCP London.
        </p>
      </div>
    </section>
  );
}

"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Map as MapIcon, MapPin } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import SiteNav from "@/components/nav/SiteNav";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import PriceBadge from "@/components/PriceBadge";
import { Chip } from "@/components/ui/chip";
import { SearchField } from "@/components/ui/search-field";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { DEFAULT_CITY_ID, getCity, listEnabledCities, parseCityId } from "@/lib/cities";
import { readPreferredCity, subscribePreferredCity, writePreferredCity } from "@/lib/cityPreference";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { formatGbp } from "@/lib/formatGbp";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { readOpeningMapLocation } from "@/lib/mapOpeningLocation";
import { nearestEnabledCity } from "@/lib/nearestCity";
import { nearbyPints, type NearbyOrigin, type NearbyPint } from "@/lib/nearbyPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatTrustDate } from "@/lib/trustPill";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { loadSlimVenuesForCityResult, type SlimVenue } from "@/lib/venuesSlim";

import "./nearby.css";

const NearbyPriceMap = dynamic(() => import("./NearbyPriceMap"), {
  ssr: false,
  loading: () => <p role="status">Loading map…</p>,
});
const CITIES = listEnabledCities();
const FILTERS_CHANGED = "pubmax:nearby-filters";

function readFilters(): string {
  const filters: unknown = window.history.state?.pubmaxNearbyFilters;
  return typeof filters === "string" ? filters : "";
}

function subscribeFilters(notify: () => void) {
  window.addEventListener(FILTERS_CHANGED, notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener(FILTERS_CHANGED, notify);
    window.removeEventListener("popstate", notify);
  };
}

function setFilter(key: "query" | "drink" | "price", value: string) {
  const filters = new URLSearchParams(readFilters());
  if (value) filters.set(key, value);
  else filters.delete(key);
  window.history.replaceState({ ...window.history.state, pubmaxNearbyFilters: filters.toString() }, "");
  window.dispatchEvent(new Event(FILTERS_CHANGED));
}

function useNearbyFilters() {
  const stored = useSyncExternalStore(subscribeFilters, readFilters, () => "");
  const filters = new URLSearchParams(stored);
  return {
    query: filters.get("query") ?? "",
    drink: filters.get("drink") ?? "",
    price: filters.get("price") ?? "",
  };
}

export default function Nearby({ initialRows }: { initialRows: NearbyPint[] }) {
  const preferredCity = useSyncExternalStore(subscribePreferredCity, readPreferredCity, () => null);
  const cityId = preferredCity ?? DEFAULT_CITY_ID;
  const city = getCity(cityId);
  const [cityLng, cityLat] = city.mapView.center;
  const [origin, setOrigin] = useState<NearbyOrigin | null>(null);
  const [area, setArea] = useState<NearbyOrigin | null>(null);
  const [mapArea, setMapArea] = useState<NearbyOrigin | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const { query, drink, price } = useNearbyFilters();
  const [mapOpen, setMapOpen] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [read, setRead] = useState<{ cityId: string; rows: SlimVenue[] | null }>();
  const [readAttempt, setReadAttempt] = useState(0);
  const mapButton = useRef<HTMLButtonElement>(null);
  const locationRequest = useRef(0);

  const locate = useCallback(async (userRequested = true) => {
    const request = ++locationRequest.current;
    setLocating(true);
    const next = await readOpeningMapLocation({ geolocation: navigator.geolocation });
    if (request !== locationRequest.current) return;
    setLocating(false);
    setLocationError(!next);
    if (next) {
      const detected = nearestEnabledCity(next.lat, next.lng);
      const preferred = readPreferredCity();
      if (!userRequested && preferred && preferred !== detected) return;
      if (detected) writePreferredCity(detected);
      setOrigin(next);
      setArea(null);
      setMapArea(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void navigator.permissions?.query({ name: "geolocation" }).then((status) => {
      if (active && status.state === "granted") void locate(false);
    }).catch(() => {});
    return () => {
      active = false;
      locationRequest.current += 1;
    };
  }, [locate]);

  const needsIndex = cityId !== DEFAULT_CITY_ID || Boolean(origin || area || query.trim());
  useEffect(() => {
    if (!needsIndex) return;
    let active = true;
    void loadSlimVenuesForCityResult(cityId).then((result) => {
      if (active) setRead({ cityId, rows: result.status === "ready" ? result.rows : null });
    }).catch(() => {
      if (active) setRead({ cityId, rows: null });
    });
    return () => { active = false; };
  }, [cityId, needsIndex, readAttempt]);

  const currentRead = read?.cityId === cityId ? read : undefined;
  const index = currentRead?.rows;
  const initialById = useMemo(() => new Map(initialRows.map((row) => [row.id, row])), [initialRows]);
  const withDrinkNames = useMemo(() => index?.map((venue) => {
    const initial = initialById.get(venue.id);
    return initial?.drink && initial.price === comparablePint(venue) && initial.source === venue.priceSource
      && initial.observedOn === venue.priceObservedAt?.slice(0, 10)
      ? { ...venue, cheapestPint: initial.drink }
      : venue;
  }), [index, initialById]);
  const rows = useMemo(() => {
    const cap = price ? Number(price) : Infinity;
    if (withDrinkNames) return nearbyPints(withDrinkNames, area ?? origin ?? (cityId === DEFAULT_CITY_ID ? CENTRAL_PATCH : { lat: cityLat, lng: cityLng }), { query, drink, maxPrice: cap });
    if (cityId !== DEFAULT_CITY_ID || query.trim()) return [];
    return initialRows.filter((row) => row.price <= cap && (!drink || row.drink === drink));
  }, [area, origin, cityId, cityLat, cityLng, drink, initialRows, withDrinkNames, price, query]);
  const drinkChoices = cityId === DEFAULT_CITY_ID ? [...new Set(initialRows.flatMap((row) => row.drink ? [row.drink] : []))].sort() : [];
  const onMapUnavailable = useCallback(() => setMapError(true), [setMapError]);
  const showingMap = mapOpen && !mapError && rows.length > 0;
  const loading = needsIndex && !currentRead;
  const areaLabel = area ? "Map area" : origin && index ? "From your location" : cityId === DEFAULT_CITY_ID ? "From central London" : `From central ${city.displayName}`;

  return (
    <>
      <div className="nearbyDesktopNav"><SiteNav /></div>
      <main id="main" className="nearbyScreen">
        <header className="nearbyHeader">
          <h1>Nearby</h1>
          <div className="nearbyHeaderActions">
            <select className="uiChip" aria-label="City" value={cityId} onChange={(event) => {
              const next = parseCityId(event.target.value);
              if (!next) return;
              locationRequest.current += 1;
              setLocating(false);
              setOrigin(null);
              setArea(null);
              setMapArea(null);
              setLocationError(false);
              setFilter("drink", "");
              writePreferredCity(next);
            }}>
              {CITIES.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
            </select>
            <YouAvatarLink className="nearbyAvatar" />
          </div>
        </header>
        <SearchField value={query} onChange={(value) => setFilter("query", value)} maxLength={120} label="Search pubs or areas" placeholder="Search pubs or areas" />
        <div className="nearbyControls">
          <Chip aria-pressed={Boolean(origin && !area)} disabled={locating} onClick={() => void locate()}><MapPin size={15} aria-hidden="true" />Near me</Chip>
          {drinkChoices.length ? (
            <select className="uiChip" aria-label="Pints" value={drink} onChange={(event) => setFilter("drink", event.target.value)}>
              <option value="">Pints</option>
              {drinkChoices.map((choice) => <option key={choice}>{choice}</option>)}
            </select>
          ) : <Link className="uiChip nearbyPintsDoor" href="/near?mode=pint" prefetch={false}>Pints</Link>}
          <select className="uiChip" aria-label="Price" value={price} onChange={(event) => setFilter("price", event.target.value)}>
            <option value="">Price</option>
            {[4, 5, 6, 7, 8].map((cap) => <option key={cap} value={cap}>Up to £{cap}</option>)}
          </select>
        </div>
        <div className="nearbySectionHead">
          <h2>{query.trim() ? "Search results" : "Cheapest nearby"}</h2>
          <Chip ref={mapButton} aria-pressed={showingMap} disabled={!rows.length} onClick={() => {
            setMapOpen(!showingMap);
            setMapError(false);
          }}><MapIcon size={16} aria-hidden="true" />{showingMap ? "View list" : "View map"}</Chip>
        </div>
        <p className="nearbyArea" role="status">
          {locationError ? `Location unavailable. ${areaLabel}.` : locating ? "Finding your location…" : areaLabel}
        </p>
        {mapError ? <p role="status">Map unavailable.</p> : null}
        {showingMap ? (
          <>
            <NearbyPriceMap rows={rows} onUnavailable={onMapUnavailable} onPan={setMapArea} />
            {mapArea ? <Chip onClick={() => {
              locationRequest.current += 1;
              setLocating(false);
              setArea(mapArea);
              setMapArea(null);
              setFilter("query", "");
              mapButton.current?.focus();
            }}>Search here</Chip> : null}
          </>
        ) : (
          <RowList label="Listed pint prices" className="nearbyRows">
            {rows.map((row) => <RowListItem
              key={row.id}
              href={venueMapUrl(row.id)}
              title={row.name}
              meta={`${row.walkMinutes} min · ${row.drink ?? "Pint"}`}
              trailing={<PriceBadge band={priceBand(row.price, priceBandAreaForVenue(row.id))} title={`${row.source} · ${formatTrustDate(Date.parse(row.observedOn))}`}>
                {formatGbp(row.price)}
                <span className="sr-only"> · {row.source} · {formatTrustDate(Date.parse(row.observedOn))}</span>
              </PriceBadge>}
            />)}
          </RowList>
        )}
        {loading && !rows.length ? <p role="status">Loading prices…</p> : null}
        {currentRead?.rows === null ? <div className="nearbyControls">
          <p role="status">Could not load prices.</p>
          <Chip onClick={() => {
            setRead(undefined);
            setReadAttempt((attempt) => attempt + 1);
          }}>Try again</Chip>
        </div> : null}
        {!loading && currentRead?.rows !== null && !rows.length ? <p role="status">
          {[query.trim(), drink, price].some(Boolean) ? "No listed pints match." : "No listed pint prices here yet."}
        </p> : null}
        <div className="nearbyLinks">
          <Link href="/pint-index" prefetch={false}>Rankings</Link>
          <Link href={cityAwareMapPath(cityId, "log=1")} prefetch={false}>Log a price</Link>
        </div>
      </main>
    </>
  );
}

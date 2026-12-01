"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Map as MapIcon, MapPin } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import SiteNav from "@/components/nav/SiteNav";
import { PalTopBarButton } from "@/components/nav/PalNavButton";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import PriceBadge from "@/components/PriceBadge";
import { Chip } from "@/components/ui/chip";
import { SearchField } from "@/components/ui/search-field";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { DEFAULT_CITY_ID, getCity, listEnabledCities, parseCityId } from "@/lib/cities";
import { readPreferredCity, subscribePreferredCity, writePreferredCity } from "@/lib/cityPreference";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { formatGbp } from "@/lib/formatGbp";
import { ICON_SIZE } from "@/lib/iconScale";
import { readOpeningMapLocation } from "@/lib/mapOpeningLocation";
import { nearestEnabledCity } from "@/lib/nearestCity";
import { nearbyPints, type NearbyOrigin, type NearbyPint } from "@/lib/nearbyPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { appliedPintPriceCap, pintPriceCapsFor } from "@/lib/pintPriceCaps";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatTrustDate } from "@/lib/trustPill";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { loadSlimVenuesForCityResult, type SlimVenue } from "@/lib/venuesSlim";

import "./nearby.css";

const NearbyPriceMap = dynamic(() => import("@/components/map/NearbyPriceMap"), {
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

function setFilter(key: "query" | "price", value: string) {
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
    price: filters.get("price") ?? "",
  };
}

function PriceSources({ rows }: { rows: NearbyPint[] }) {
  if (!rows.length) return null;
  return <details className="nearbySources">
    <summary>Price sources</summary>
    <ul aria-label="Price sources">
      {rows.map((row) => <li key={row.id}>
        <span>{row.name} · {formatGbp(row.price)}</span>
        <span>{row.source} · <time dateTime={row.observedOn}>{formatTrustDate(Date.parse(row.observedOn))}</time></span>
      </li>)}
    </ul>
  </details>;
}

export default function Nearby({ initialRows }: { initialRows: NearbyPint[] }) {
  const preferredCity = useSyncExternalStore(subscribePreferredCity, readPreferredCity, () => null);
  const cityId = preferredCity ?? DEFAULT_CITY_ID;
  const city = getCity(cityId);
  const [cityLng, cityLat] = city.mapView.center;
  const [origin, setOrigin] = useState<NearbyOrigin | null>(null);
  const [area, setArea] = useState<NearbyOrigin | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const { query, price } = useNearbyFilters();
  const maxPrice = price ? appliedPintPriceCap(Number(price)) : NO_PINT_PRICE_CAP;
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

  const needsIndex = cityId !== DEFAULT_CITY_ID || Boolean(origin || area || query.trim()) || hasPintPriceCap(maxPrice);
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
  const rows = useMemo(() => {
    const cap = hasPintPriceCap(maxPrice) ? maxPrice : Infinity;
    if (index) return nearbyPints(index, area ?? origin ?? (cityId === DEFAULT_CITY_ID ? CENTRAL_PATCH : { lat: cityLat, lng: cityLng }), { query, maxPrice: cap });
    if (needsIndex) return [];
    return initialRows;
  }, [area, origin, cityId, cityLat, cityLng, initialRows, index, maxPrice, needsIndex, query]);
  const mapCenter = useMemo<[number, number]>(() => {
    const point = area ?? origin;
    return point ? [point.lng, point.lat] : [cityLng, cityLat];
  }, [area, origin, cityLng, cityLat]);
  const onMapUnavailable = useCallback(() => setMapError(true), [setMapError]);
  const onMapSearch = useCallback((point: NearbyOrigin) => {
    locationRequest.current += 1;
    setLocating(false);
    setArea(point);
    setFilter("query", "");
    mapButton.current?.focus();
  }, []);
  const showingMap = mapOpen && !mapError;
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
              setLocationError(false);
              writePreferredCity(next);
            }}>
              {CITIES.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}
            </select>
            <PalTopBarButton pathname="/nearby" />
            <YouAvatarLink className="nearbyAvatar" />
          </div>
        </header>
        <SearchField value={query} onChange={(value) => setFilter("query", value)} maxLength={120} label="Search pubs or areas" placeholder="Search pubs or areas" />
        <div className="nearbyControls">
          <Chip aria-pressed={Boolean(origin && !area)} disabled={locating} onClick={() => void locate()}><MapPin size={ICON_SIZE.meta} aria-hidden="true" />Near me</Chip>
          <Chip aria-pressed="true" disabled>Pints</Chip>
          <select className="uiChip" aria-label="Price" value={maxPrice} onChange={(event) => setFilter("price", event.target.value)}>
            {pintPriceCapsFor(maxPrice).map((cap) => <option key={cap.maxPrice} value={cap.maxPrice}>{cap.label}</option>)}
          </select>
        </div>
        <div className="nearbySectionHead">
          <h2>{query.trim() ? "Search results" : "Cheapest nearby"}</h2>
          <Chip ref={mapButton} aria-pressed={showingMap} onClick={() => {
            setMapOpen(!showingMap);
            setMapError(false);
          }}><MapIcon size={16} aria-hidden="true" />{showingMap ? "View list" : "View map"}</Chip>
        </div>
        <p className="nearbyArea" role="status">
          {locationError ? `Location unavailable. ${areaLabel}.` : locating ? "Finding your location…" : areaLabel}
        </p>
        {mapError ? <p role="status">Map unavailable.</p> : null}
        {showingMap ? (
          <NearbyPriceMap rows={rows} center={mapCenter} onUnavailable={onMapUnavailable} onSearch={onMapSearch} />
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
        <PriceSources rows={rows} />
        {loading && !rows.length ? <p role="status">Loading prices…</p> : null}
        {currentRead?.rows === null ? <div className="nearbyControls">
          <p role="status">Could not load prices.</p>
          <Chip onClick={() => {
            setRead(undefined);
            setReadAttempt((attempt) => attempt + 1);
          }}>Try again</Chip>
        </div> : null}
        {!loading && currentRead?.rows !== null && !rows.length ? <p role="status">
          {showingMap || area ? "No prices here yet" : query.trim() || hasPintPriceCap(maxPrice) ? "No listed pints match." : "No listed pint prices here yet."}
        </p> : null}
        <div className="nearbyLinks">
          <Link href="/pint-index" prefetch={false}>Rankings</Link>
          <Link href={cityAwareMapPath(cityId, "log=1")} prefetch={false}>Log a price</Link>
        </div>
      </main>
    </>
  );
}

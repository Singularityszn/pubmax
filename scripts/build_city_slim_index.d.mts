import type { CityDef } from "./fetch_city_osm_pubs.mjs";
export function cityVenueIdForPub(city: CityDef, pub: { name: string; address?: string; lat: number; lng: number }): string;
export function areaLabelForPub(pub: { locality?: string }, displayName: string): string;
type CityVenueInput = {
  name: string;
  address?: string;
  lat: number;
  lng: number;
  kind?: string;
  id?: string;
  osmId?: string;
};
export function isBirminghamMembersClub(pub: Pick<CityVenueInput, "name" | "kind" | "id" | "osmId">): boolean;
export function buildCitySlim(city: CityDef, pack: { pubs: CityVenueInput[] }, bundleRows?: unknown[]): { slim: Array<{ id: string; name: string; lat: number; lng: number; kind?: string; cheapestPrice: number | null; filterHints: { amenities: { food: boolean } } }>; droppedOob: number; droppedDup: number };

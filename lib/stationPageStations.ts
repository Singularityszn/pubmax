import stationData from "@/data/tfl_station_zones.json";
import stationPageData from "@/data/station_page_stations.json";

export type Station = { name: string; lat: number; lng: number; zone: number };
/** Any place a guide can measure from: a station or a landmark. */
export type GuidePoint = Omit<Station, "zone">;

const stationPageNames = new Set(stationPageData.stations);
export const stations: Station[] = stationData.stations.filter((station) => stationPageNames.has(station.name));

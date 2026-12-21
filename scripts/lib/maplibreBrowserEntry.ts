// The only MapLibre exports a browser gets. lib/maplibreEngine.ts takes its
// types from this list, so a missing name is a type error.
export {
  Map, Marker, NavigationControl, LngLat, LngLatBounds, MercatorCoordinate,
  addProtocol, removeProtocol, setWorkerUrl, prewarm, clearPrewarmedResources,
} from "maplibre-gl";

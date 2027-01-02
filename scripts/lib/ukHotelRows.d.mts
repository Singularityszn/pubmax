export const HOTEL_KINDS: string[];
export function ukHotelRows(
  elements: readonly { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[],
  places: readonly { name: string; lat: number; lng: number; kind: string }[],
): { brands: string[]; places: string[]; hotels: [ref: string, name: string, where: string, lat: number, lng: number, kind: number, also: string][] };

export type EstimatePoint = { id: string; lat: number; lng: number; priceGbp?: number; chain?: boolean; locality?: string | null; postcode?: string | null; observedAt?: string | null };
export type BuiltEstimate = { priceGbp: number; basis: "nearby" | "locality" | "postcode_area" | "nearest_region" | "uk_median"; sampleSize: number; detail: string | number };
export function buildUkEstimateModel(samples: readonly EstimatePoint[], now?: number): (pub: EstimatePoint) => BuiltEstimate | null;

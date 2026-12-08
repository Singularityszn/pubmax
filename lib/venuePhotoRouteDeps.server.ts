import "server-only";

import { crosspostVenuePhotoToFeed } from "@/lib/venuePhotoCrosspost.server";
import {
  supabaseVenuePhotoStorage,
  type VenuePhotoStorage,
} from "@/lib/venuePhotoMedia.server";

export type VenuePhotoRouteDeps = {
  storage: VenuePhotoStorage;
  crosspost: typeof crosspostVenuePhotoToFeed;
};

const defaultVenuePhotoRouteDeps: VenuePhotoRouteDeps = {
  storage: supabaseVenuePhotoStorage,
  crosspost: crosspostVenuePhotoToFeed,
};

let testDeps: Partial<VenuePhotoRouteDeps> | null = null;

export function __setVenuePhotoRouteDepsForTest(
  deps: Partial<VenuePhotoRouteDeps> | null,
): void {
  testDeps = deps;
}

export function venuePhotoRouteDeps(): VenuePhotoRouteDeps {
  return { ...defaultVenuePhotoRouteDeps, ...testDeps };
}

import { LONDON_COLLAGE_PHOTOS, type LondonCollagePhoto } from "@/lib/landingLondonCollage";

/** The one pub on the welcome card. The photo is of this pub, matched by id. */
export const WELCOME_PUB = { venueId: "venue-13sug69", photoId: "crown-tavern" } as const;

export type WelcomePub = { name: string; price: string; photoId: string };

export function welcomePhoto(id: string): LondonCollagePhoto | null {
  return LONDON_COLLAGE_PHOTOS.find((photo) => photo.id === id) ?? null;
}

export const WELCOME_PHOTOS: readonly LondonCollagePhoto[] = [
  "parliament-big-ben",
  "southwark-shard",
  "leadenhall-boxhall",
  "thames-st-pauls",
  "canary-wharf-sunset",
].flatMap((id) => welcomePhoto(id) ?? []);

export const WELCOME_PHOTO_SIZES = "(min-width: 901px) 54vw, 100vw";

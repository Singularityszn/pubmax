import { getImageProps } from "next/image";
import { resolveVenueImage, venueImageLoader } from "@/lib/venueImages";

export const WALK_POSTER = { sizes: "(max-width: 767px) 100vw, 540px", maxWidth: 1080 } as const;

/** The candidates the first walk's poster picks from, so the opening script can ask for the same file sooner. */
export function walkPosterCandidates(url: string | null | undefined): string | undefined {
  const src = resolveVenueImage([{ url: url ?? null, provenance: "chain" }])?.url;
  if (!src) return undefined;
  return getImageProps({ src, alt: "", fill: true, sizes: WALK_POSTER.sizes, loader: venueImageLoader(WALK_POSTER.maxWidth) }).props.srcSet;
}

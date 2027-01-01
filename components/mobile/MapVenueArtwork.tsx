import VenueImage from "@/components/media/VenueImage";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { pubSignSpec } from "@/lib/wildPubSign";

import "@/components/wild/pubSign.css";

export default function MapVenueArtwork({ name, imageUrl, sizes = "56px", photoOnly }: { name: string; imageUrl?: string; sizes?: string; photoOnly?: boolean }) {
  const sign = pubSignSpec(name);
  const letters = authAvatarInitials(sign.lines.join(" "));
  const fallback = photoOnly ? null : (
    <span className="pubSign mapVenueSign" data-paint={sign.paint} data-ink={sign.ink} data-letters={letters} />
  );
  return imageUrl ? (
    <VenueImage sources={[{ url: imageUrl, provenance: "chain" }]} alt="" credit="icon"
      fill frame="cover" fit="cover" sizes={sizes} maxWidth={384} unavailableFallback={fallback} />
  ) : fallback;
}

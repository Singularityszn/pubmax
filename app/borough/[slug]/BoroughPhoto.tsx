import PlacePhoto from "@/components/listing/PlacePhoto";
import { boroughPlacePhoto, londonPlacePhoto } from "@/components/listing/placePhotoRules";

// A borough page carries a photograph of its own borough where lib/landingImagery.ts
// holds one, else of the city (captain, 6 Sep 2026). It follows the ranked pubs, which
// are what the page is for. `.boroughPhoto` caps its height, so it is never wider than 462px.
export default function BoroughPhoto({ borough }: { borough: string }) {
  const photo = boroughPlacePhoto(borough) ?? londonPlacePhoto();
  if (!photo) return null;
  return (
    <PlacePhoto
      photo={photo}
      caption={photo.scope === "london" ? "London skyline" : undefined}
      sizes="(min-width: 520px) 462px, calc(100vw - 44px)"
      className="boroughPhoto"
    />
  );
}

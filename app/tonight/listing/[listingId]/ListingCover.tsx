"use client";

import Image from "next/image";
import { useState } from "react";
import { resolveVenueImage, venueImageLoader } from "@/lib/venueImages";

export default function ListingCover({ name, imageUrl }: { name: string; imageUrl?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const image = resolveVenueImage([{ url: imageUrl, provenance: "chain" }]);
  return <div className="listingCover">
    {image && image.url !== failedUrl ? <>
      <Image src={image.url} alt={name} fill sizes="(max-width: 768px) 100vw, 640px"
        loader={venueImageLoader(1080)} onError={() => setFailedUrl(image.url)} priority />
      <span className="listingPhotoCredit">Photo from the pub</span>
    </> : <span className="listingInitial" role="img" aria-label={`No photo available for ${name}`}>{name.charAt(0).toLocaleUpperCase("en-GB")}</span>}
  </div>;
}

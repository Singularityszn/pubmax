// A photo band uses the encoded files directly and carries its own credit.
//
// A plain <picture> rather than next/image, for two reasons a landing feels:
// the files are already encoded at the two widths and both formats
// (scripts/landing/build-landing-photos.mjs), so the optimizer would re-encode
// an optimal file and add a /_next/image request to the LCP path; and the
// landing document is prerendered and CDN-held, so the fewer moving parts in
// front of the first paint the better.
//
// The placeholder is inline base64 in the element's own style, so it paints
// with the HTML and the band never opens as a hole. The credit is part of the
// component rather than the caller's problem: a CC BY photograph without its
// photographer's name beside it is one we had no right to publish.

import { lastOf } from "@/lib/tuple";
import {
  landingPhotoAlt,
  landingPhotoCreditNamesPlace,
  landingPhotoSrc,
  landingPhotoSrcSet,
  LANDING_PHOTO_WIDTHS,
  type ResolvedLandingPhoto,
} from "@/lib/landingImagery";

import "./landingPhoto.css";

const WIDEST = lastOf(LANDING_PHOTO_WIDTHS);

export default function LandingPhoto({
  resolved,
  sizes,
  priority = false,
  preloadMedia,
  className = "",
  layout = "band",
}: {
  resolved: ResolvedLandingPhoto;
  /** What width the photograph really paints at, so the browser picks a file. */
  sizes: string;
  /** True on the ONE image that is the route's own largest paint, never more. */
  priority?: boolean;
  /**
   * The viewports on which this photograph, not another image, is the largest
   * paint. A high-priority preload fires only where the query matches, so
   * other viewports keep the image lazy and fetch it after their own LCP.
   */
  preloadMedia?: string;
  className?: string;
  layout?: "band" | "cover";
}) {
  const { photo } = resolved;
  return (
    <div
      className={`landingPhoto landingPhoto--${layout} ${className}`.trim()}
      data-photo-scope={resolved.scope}
    >
      {preloadMedia ? (
        <link
          rel="preload"
          as="image"
          type="image/avif"
          media={preloadMedia}
          imageSrcSet={landingPhotoSrcSet(photo, "avif")}
          imageSizes={sizes}
          fetchPriority="high"
        />
      ) : null}
      <picture>
        <source type="image/avif" srcSet={landingPhotoSrcSet(photo, "avif")} sizes={sizes} />
        <source type="image/webp" srcSet={landingPhotoSrcSet(photo, "webp")} sizes={sizes} />
        <img
          className="landingPhoto__img"
          src={landingPhotoSrc(photo, WIDEST, "webp")}
          width={photo.width}
          height={photo.height}
          alt={landingPhotoAlt(resolved)}
          decoding={priority ? "sync" : "async"}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          sizes={sizes}
          style={{ backgroundImage: `url(${photo.blurDataUrl})` }}
        />
      </picture>
      <span className="landingPhoto__scrim" aria-hidden="true" />
      <LandingPhotoCredit resolved={resolved} />
    </div>
  );
}

/**
 * Who took the photograph and under what licence. A CC BY picture without its
 * photographer's name beside it is one we had no right to publish, so this is
 * part of the lane rather than a caller's option.
 *
 * The band keeps the credit above its scrim. The place is named when the
 * photograph shows another part of the area rather than the named pub.
 */
function LandingPhotoCredit({
  resolved,
}: {
  resolved: ResolvedLandingPhoto;
}) {
  const { photo } = resolved;
  return (
    <p className="landingPhotoCredit">
      {landingPhotoCreditNamesPlace(resolved.scope) ? (
        <>
          <a href={photo.credit.sourceUrl} target="_blank" rel="noopener noreferrer">
            {photo.place}
          </a>
          {". "}
        </>
      ) : null}
      {"Photo: "}
      {landingPhotoCreditNamesPlace(resolved.scope) ? (
        photo.credit.author
      ) : (
        <a href={photo.credit.sourceUrl} target="_blank" rel="noopener noreferrer">
          {photo.credit.author}
        </a>
      )}
      {", "}
      <a href={photo.credit.licenceUrl} target="_blank" rel="noopener noreferrer">
        {photo.credit.licence}
      </a>
    </p>
  );
}

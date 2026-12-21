// Puts the photos of ONE request in its form, small enough to send. The host
// refuses the whole body over its limit before our code runs, so the photos
// share one budget. No photo takes the location that a phone writes in the file:
// one that fits its share goes without its metadata, with the same pixels, and a
// heavier one is redrawn as a smaller JPEG.

import {
  FUNCTION_REQUEST_BODY_LIMIT_BYTES,
  UPLOAD_FIELDS_ALLOWANCE_BYTES,
  UPLOAD_PHOTO_MAX_BYTES,
} from "@/lib/uploadBodyLimit";

const PHOTOS_BUDGET_BYTES = FUNCTION_REQUEST_BODY_LIMIT_BYTES - UPLOAD_FIELDS_ALLOWANCE_BYTES;

class PhotoFitError extends Error {}

/** What to tell the person: why a photo could not go, or `otherwise` when the send failed on something else. */
export function photoFitMessage(error: unknown, otherwise: string): string {
  return error instanceof PhotoFitError ? error.message : otherwise;
}

/** Sets each photo on the form under its field name. A photo that cannot go throws an error for `photoFitMessage`. */
export async function attachPhotos(form: FormData, photos: Readonly<Record<string, File | null | undefined>>): Promise<void> {
  const lightestFirst = Object.entries(photos)
    .filter((entry): entry is [string, File] => Boolean(entry[1]))
    .sort(([, a], [, b]) => a.size - b.size);
  let left = PHOTOS_BUDGET_BYTES;
  for (const [index, [field, photo]] of lightestFirst.entries()) {
    const share = Math.min(UPLOAD_PHOTO_MAX_BYTES, Math.floor(left / (lightestFirst.length - index)));
    const ready = (photo.size <= share ? await photoWithoutMetadata(photo) : null) ?? await smallerPhoto(photo, share);
    form.set(field, ready);
    left -= ready.size;
  }
}

/** Null when only a redraw can take the metadata out: another format, or a file that does not read. */
export async function photoWithoutMetadata(photo: File): Promise<File | null> {
  const { detectImageKind, stripMetadataKeepingTurn } = await import("@/lib/imageSafety");
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const kind = detectImageKind(bytes);
  if (!kind) return null;
  try {
    const bare = stripMetadataKeepingTurn(bytes, kind);
    if (bare.length === bytes.length) return photo;
    return new File([new Uint8Array(bare)], photo.name, { type: photo.type, lastModified: photo.lastModified });
  } catch {
    return null;
  }
}

async function smallerPhoto(photo: File, budget: number): Promise<File> {
  const { fitMomentPhoto } = await import("@/lib/momentPhotoFit");
  const fitted = await fitMomentPhoto(photo, budget);
  if (fitted.outcome === "fitted") return fitted.file;
  throw new PhotoFitError(fitted.outcome === "unreadable"
    ? "Could not open that photo. Remove it, then choose another one."
    : "That photo is too large to send. Remove it, then choose another one.");
}

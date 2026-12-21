// Puts the photos of ONE request in its form, small enough to send. The host
// refuses the whole body over its limit before our code runs, so the photos
// share one budget. A photo that fits its share goes as it is. A heavier one is
// redrawn as a smaller JPEG, without the location a phone writes in the file.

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
    const ready = photo.size <= share ? photo : await smallerPhoto(photo, share);
    form.set(field, ready);
    left -= ready.size;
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

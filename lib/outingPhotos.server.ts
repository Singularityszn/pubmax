import "server-only";

import { z } from "zod";
import { OUTING_JPEG_URL_LIMIT, OUTING_PHOTO_AUDIENCES } from "@/lib/outingPhotoLimits";
import { isMissingTableSchema } from "@/lib/storeBackend";
import { requireSupabaseAdmin, STORAGE_BUCKET } from "@/lib/supabase";
import type { PreparedImage } from "@/lib/uploadedImage.server";
import type { OutingRecord, OutingView } from "@/lib/hostedOutings.server";

const upload = z.strictObject({ type: z.literal("photo"), image: z.string(), audience: z.enum(OUTING_PHOTO_AUDIENCES) });
const files = "outing_album_files";
const key = (id: string) => "outing-albums/" + z.uuid().parse(id) + ".jpg";
const unavailable = () => new Error("Album storage unavailable");

export function photoRequest(action: Record<string, unknown>) {
  const value = action.input;
  return action.type === "activity" && !!value && typeof value === "object" && "type" in value && value.type === "photo";
}

export async function cleanOutingPhoto(input: unknown, maxBytes?: number) {
  const parsed = upload.safeParse(input);
  if (!parsed.success) return null;
  const parts = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(parsed.data.image);
  if (!parts) return null;
  const bytes = Buffer.from(parts[2]!, "base64");
  if (bytes.toString("base64") !== parts[2]) return null;
  const { prepareUploadedImage } = await import("@/lib/uploadedImage.server");
  const image = await prepareUploadedImage(new File([bytes], "album", { type: parts[1] }), {
    outputWidth: 640, outputHeight: 640, fit: "inside", jpegQuality: 75, noun: "Photo", maxBytes,
    fail: (_, message) => new Error(message),
  });
  const jpeg = "data:image/jpeg;base64," + image.bytes.toString("base64");
  if (jpeg.length > OUTING_JPEG_URL_LIMIT) return null;
  return { image, input: { type: "photo", jpeg, audience: parsed.data.audience } };
}

export async function saveOutingPhoto(user: string, id: string, image: PreparedImage) {
  const { uploadUploadedImageObject, proveUploadedImageWrite, readUploadedImageObject } = await import("@/lib/uploadedImage.server");
  const { error } = await requireSupabaseAdmin().from(files).insert({ id, owner_id: user });
  if (error) throw unavailable();
  const path = key(id);
  if (await uploadUploadedImageObject(path, image.bytes, image.contentType, { upsert: false })) throw unavailable();
  if (await proveUploadedImageWrite(path, image, readUploadedImageObject) === "corrupt") throw unavailable();
}

export function albumIds(record: OutingRecord) {
  return record.guests.flatMap(g => g.activity?.photos?.map(photo => photo.id) ?? []);
}

export async function fillOutingPhotos(view: OutingView) {
  const photos = view.activities?.photos;
  if (!photos?.length) return;
  const { downloadUploadedImageObject } = await import("@/lib/uploadedImage.server");
  await Promise.all(photos.map(async photo => {
    if (photo.jpeg) return;
    const image = await downloadUploadedImageObject(key(photo.id));
    if (image) photo.jpeg = "data:image/jpeg;base64," + image.bytes.toString("base64");
  }));
}

// A failed delete stays due. Never discard a file on an ambiguous commit response.
export async function purgeOutingPhotos(ids?: string[]) {
  if (ids && !ids.length) return;
  const db = requireSupabaseAdmin();
  let due = db.from(files).select("id").lte("delete_after", "now").order("delete_after").limit(100);
  if (ids) due = due.in("id", ids);
  const { data, error } = await due;
  if (error && isMissingTableSchema(error, files)) return;
  if (error) throw unavailable();
  if (!data?.length) return;
  const expired = data.map(row => row.id);
  const removed = await db.storage.from(STORAGE_BUCKET).remove(expired.map(key));
  if (removed.error) throw unavailable();
  const cleared = await db.from(files).delete().in("id", expired).lte("delete_after", "now");
  if (cleared.error) throw unavailable();
}

export async function ownedOutingPhotoKeys(user: string) {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    let query = requireSupabaseAdmin().from(files).select("id").eq("owner_id", user).order("id").limit(1000);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error && isMissingTableSchema(error, files)) return [];
    if (error) throw unavailable();
    keys.push(...data.map(row => key(row.id)));
    if (data.length < 1000) return keys;
    cursor = data.at(-1)!.id;
  }
}

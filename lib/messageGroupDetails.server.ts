import "server-only";

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { log } from "@/lib/log";
import { cleanGroupTitle, type GroupDetailsChange } from "@/lib/messageGroupThread";
import { notifyMessageRecipients } from "@/lib/messageNotifications.server";
import { messageAdultRefusal, messageSuspendedRefusal } from "@/lib/messageSafety.server";
import { broadcastMessageSent, deferMessagesSignal } from "@/lib/messagesBroadcast.server";
import { readClientMessageId, type messagesStore } from "@/lib/messagesStore";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import {
  prepareProfileImage,
  ProfileImageError,
  PROFILE_IMAGE_RATE_LIMIT,
  PROFILE_IMAGE_RATE_WINDOW_MS,
  promoteStagedProfileImage,
  signProfileImageObject,
  stagePreparedProfileImage,
  type UploadedProfileImage,
} from "@/lib/profileImageMedia.server";
import { defaultProfileImageRouteDeps } from "@/lib/profileImageRoute.server";
import { defaultProfileImageServeDeps, profileImageResponse } from "@/lib/profileImageServe.server";
import { profileImageServingKey } from "@/lib/profileImageSlots";
import { hashActor } from "@/lib/supabase";
import { scanUploadedImage } from "@/lib/uploadedImageScan.server";

type GroupReader = {
  conversationId: string;
  handle: string;
  store: ReturnType<typeof messagesStore>;
};

function notFound(): Response {
  return publicApiError("Conversation not found.", "NOT_FOUND", 404, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function groupForMember({ conversationId, handle, store }: GroupReader) {
  const group = await store.membership(conversationId);
  return group?.kind === "group" && group.handles.includes(handle) ? group : null;
}

export async function readGroupPhoto(
  reader: GroupReader,
  generation: string,
  download = defaultProfileImageServeDeps.downloadObject,
): Promise<Response> {
  if (!readClientMessageId(generation)) return notFound();
  const group = await groupForMember(reader);
  if (group?.photoGeneration !== generation) return notFound();
  const photo = await download(profileImageServingKey("group-photo", reader.conversationId, generation));
  return photo ? profileImageResponse(photo, "private, no-store") : notFound();
}

async function removeKeys(storage: typeof defaultProfileImageRouteDeps.storage, keys: string[]) {
  try {
    await storage.remove(keys);
  } catch (error) {
    log("warn", "group_photo.cleanup_failed", { error: String(error) });
  }
}

function photoFailure(error: unknown): Response {
  if (error instanceof ProfileImageError) {
    const status = error.code === "TOO_LARGE" ? 413 : error.code === "STORAGE_UNAVAILABLE" ? 503 : 400;
    return publicApiError(error.message, error.code, status, { retryable: status === 503 });
  }
  return publicApiError("Couldn't save the group photo. Try again.", "UNAVAILABLE", 503, {
    retryable: true,
  });
}

type DetailsRequest = GroupReader & {
  userId: string;
  body: Record<string, unknown>;
  photo: File | null;
};

export async function changeGroupDetails(
  input: DetailsRequest,
  { storage, moderation } = defaultProfileImageRouteDeps,
): Promise<Response> {
  const { conversationId, handle, store, userId, body, photo } = input;
  const group = await groupForMember(input);
  if (!group) return notFound();

  const key = `group-details:${hashActor(userId)}`;
  if (await isLimited(key, key, PROFILE_IMAGE_RATE_LIMIT, PROFILE_IMAGE_RATE_WINDOW_MS, { failClosed: true })) {
    return publicApiError("Too many group changes. Try again later.", "RATE_LIMITED", 429, { retryable: true });
  }
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  const adult = await messageAdultRefusal(userId);
  if (adult) return adult;
  const suspended = await messageSuspendedRefusal(handle);
  if (suspended) return suspended;

  let change: GroupDetailsChange;
  let upload: UploadedProfileImage | undefined;
  if (body.action === "rename-group" && !photo) {
    const title = cleanGroupTitle(body.title);
    if (!title) return publicApiError("Enter a group name without profanity.", "INVALID_GROUP_NAME", 400);
    change = { title };
  } else if (body.action === "remove-group-photo" && !photo) {
    change = { photoGeneration: null };
  } else if (body.action === "set-group-photo" && photo) {
    try {
      const prepared = await prepareProfileImage(photo, "group-photo");
      upload = await stagePreparedProfileImage("group-photo", conversationId, prepared, storage);
      const scan = await scanUploadedImage({
        surface: "group-photo",
        signedUrl: await signProfileImageObject(upload.stagingKey, storage),
        adapter: moderation,
      });
      if (scan.verdict === "refused") {
        await removeKeys(storage, [upload.stagingKey]);
        return publicApiError("That photo did not pass our checks. Choose another.", "PHOTO_REFUSED", 400);
      }
      await promoteStagedProfileImage(upload, storage);
      change = { photoGeneration: upload.generation };
    } catch (error) {
      if (upload) await removeKeys(storage, [upload.stagingKey, upload.objectKey]);
      return photoFailure(error);
    }
  } else {
    return publicApiError("Choose one group detail to change.", "INVALID_REQUEST", 400);
  }

  const result = await store.updateGroupDetails(conversationId, handle, change);
  if (result.status === "unavailable") {
    // A lost response may follow a successful commit. Keep its private bytes.
    return publicApiError("Couldn't save the group details. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  if (result.status !== "updated") {
    if (upload) await removeKeys(storage, [upload.objectKey]);
    if (result.status === "not-found") return notFound();
    if (result.status === "invalid") return publicApiError("Enter a group name without profanity.", "INVALID_GROUP_NAME", 400);
    return jsonNoStore({ updated: false });
  }
  const previous = result.previousPhotoGeneration;
  deferMessagesSignal(async () => {
    await Promise.allSettled([
      broadcastMessageSent(conversationId, [...group.handles]),
      notifyMessageRecipients(result.message),
      ...(previous ? [removeKeys(storage, [profileImageServingKey("group-photo", conversationId, previous)])] : []),
    ]);
  });
  return jsonNoStore({ updated: true });
}

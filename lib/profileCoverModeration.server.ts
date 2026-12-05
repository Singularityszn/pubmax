import "server-only";

import {
  moderateDurableProfileCoverAcrossStores,
  profileCoverPhotoStore,
  recordMirrorCoverEvidence,
} from "@/lib/profileCoverPhotoStore";
import type { ProfileImageSlot } from "@/lib/profileImageSlots";
import {
  moderateProfileImage,
  profileImageState,
  profileStore,
} from "@/lib/profileStore";

export async function moderateProfileImageAcrossStores(
  handle: string,
  slot: ProfileImageSlot,
  action: "hide" | "restore",
  note?: string,
  staffRoleId?: string | null,
): Promise<boolean> {
  const profile = await profileStore().getByHandle(handle);
  if (!profile) return false;
  const image = profileImageState(profile, slot);
  if (action === "hide") {
    if (note !== "child_abuse_imagery" && note !== "terrorism") return false;
    if (!image.reportCount || image.moderatedAt) return false;
  }
  if (slot === "cover") {
    const durable = await moderateDurableProfileCoverAcrossStores(
      handle,
      action === "hide" ? "hidden" : "approved",
      note,
      undefined,
      staffRoleId,
    );
    if (durable !== null) return durable;
  }
  if (slot !== "cover") return moderateProfileImage(handle, slot, action, note);
  const mirror = profileImageState(profile, "cover");
  const rows = action === "hide"
    ? await profileCoverPhotoStore().listApproved(profile.id)
    : await profileCoverPhotoStore().listHidden();
  const matching = rows.find((row) => row.profileId === profile.id && row.generation === mirror.generation);
  if (!matching && (!mirror.objectKey || !mirror.generation)) return false;
  const ok = await moderateProfileImage(handle, slot, action, note);
  if (ok && matching) await profileCoverPhotoStore().moderate(matching.id, action === "hide" ? "hidden" : "approved", note);
  if (ok && !matching && action === "hide" && note) recordMirrorCoverEvidence(profile, note);
  return ok;
}

export async function moderateProfileCoverPhotoAcrossStores(
  handle: string,
  coverId: string,
  action: "hide" | "restore",
  note?: string,
  staffRoleId?: string | null,
): Promise<boolean> {
  const profile = await profileStore().getByHandle(handle);
  if (!profile) return false;

  const cover = await profileCoverPhotoStore().getById(coverId);
  if (!cover || cover.profileId !== profile.id) return false;
  if (action === "hide" && (note !== "child_abuse_imagery" && note !== "terrorism"
    || !cover.reportCount || cover.moderatedAt)) return false;

  const durable = await moderateDurableProfileCoverAcrossStores(handle, action === "hide" ? "hidden" : "approved", note, coverId, staffRoleId);
  if (durable !== null) return durable;
  const mirror = profileImageState(profile, "cover");
  if (mirror.objectKey && mirror.generation === cover.generation) {
    await profileStore().moderateOwnedImage(handle, "cover", action, note, cover.generation);
  }

  return profileCoverPhotoStore().moderate(
    coverId,
    action === "hide" ? "hidden" : "approved",
    note,
  );
}

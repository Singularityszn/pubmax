import "server-only";

import { memoryCoverEvidenceKeys, profileCoverPhotoStore } from "@/lib/profileCoverPhotoStore";
import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { admin, isMissingTableSchema } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";

type CoverReplacement = { objectKey: string; generation: string; moderationState: "approved" } | null;

export async function replaceOwnerCover(profile: ProfileRecord, image: CoverReplacement): Promise<{ profile: ProfileRecord; preserveObject: boolean } | null> {
  if (isSupabaseConfigured()) {
    const { data, error } = await admin().rpc("replace_profile_cover_for_owner", {
      p_profile_id: profile.id, p_expected_generation: profile.coverGeneration ?? null,
      p_new_generation: image?.generation ?? null, p_new_key: image?.objectKey ?? null,
    });
    if (error) throw new Error(error.message);
    if (!data) return null;
    const updated = await profileStore().getById(profile.id);
    if (!updated) throw new Error("Profile unavailable after cover replacement");
    return { profile: updated, preserveObject: data.preserve_object === true };
  }
  const current = await profileStore().getByHandle(profile.handle);
  if (!current || current.id !== profile.id || current.coverGeneration !== profile.coverGeneration) return null;
  const updated = await profileStore().setOwnedImage(profile.handle, "cover", image);
  if (!updated) return null;
  const rows = await profileCoverPhotoStore().listForOwner(profile.id);
  const preserveObject = Boolean(profile.coverObjectKey && (
    memoryCoverEvidenceKeys(profile.id).includes(profile.coverObjectKey)
    || rows.some((row) => row.objectKey === profile.coverObjectKey)
  ));
  return { profile: updated, preserveObject };
}

export async function evidenceCoverKeys(profileId: string): Promise<string[]> {
  if (!isSupabaseConfigured()) return memoryCoverEvidenceKeys(profileId);
  const keys: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin().from("profile_cover_illegal_evidence").select("object_key")
      .eq("profile_id", profileId).order("id").range(offset, offset + 999);
    if (error) {
      const failure = new Error(error.message);
      if (isMissingTableSchema(failure, "profile_cover_illegal_evidence")) return keys;
      throw failure;
    }
    const rows = data ?? [];
    keys.push(...rows.map((row: { object_key: string }) => row.object_key));
    if (rows.length < 1000) return keys;
  }
}

export async function detachCoversForPurge(profileId: string): Promise<string[]> {
  if (isSupabaseConfigured()) {
    const { data, error } = await admin().rpc("detach_profile_covers_for_purge", { p_profile_id: profileId });
    if (error || !Array.isArray(data)) throw new Error(error?.message ?? "Profile not found");
    return data as string[];
  }
  const store = profileCoverPhotoStore();
  for (const row of await store.listForOwner(profileId)) await store.remove(row.id, profileId);
  return memoryCoverEvidenceKeys(profileId);
}

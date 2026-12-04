import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { SocialImageScreeningError, checkSocialImage } from "@/lib/socialPostModeration";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { downloadUploadedImageObject } from "@/lib/uploadedImage.server";

type LegacyPhoto = { kind: "primary" | "gallery"; id: string; objectKey: string; sha256: string; pending: boolean; approved: boolean };
type Dependencies = {
  list(): Promise<LegacyPhoto[]>;
  download(photo: LegacyPhoto): Promise<Buffer>;
  check(bytes: Buffer): Promise<void>;
  finish(photo: LegacyPhoto, outcome: "passed" | "hidden"): Promise<boolean>;
};

export async function screenLegacyPhotos(deps: Dependencies, dryRun: boolean) {
  const counts = { checked: 0, failed: 0, published: 0, hidden: 0, errors: [] as { kind: LegacyPhoto["kind"]; id: string; message: string }[] };
  const photos = await deps.list();
  counts.published = photos.filter((photo) => photo.approved).length;
  counts.failed = photos.filter((photo) => !photo.approved && !photo.pending).length;
  for (const photo of photos.filter((item) => item.pending && item.approved)) {
    try {
      const bytes = await deps.download(photo);
      let outcome: "passed" | "hidden" = "passed";
      try {
        await deps.check(bytes);
      } catch (error) {
        if (!(error instanceof SocialImageScreeningError) || error.code !== "IMAGE_REFUSED") throw error;
        outcome = "hidden";
        if (dryRun) counts.failed += 1;
      }
      counts.checked += 1;
      if (!dryRun) {
        if (!await deps.finish(photo, outcome)) throw new Error("Photo changed before update");
        if (outcome === "hidden") { counts.published -= 1; counts.failed += 1; counts.hidden += 1; }
      }
    } catch (error) {
      counts.errors.push({ kind: photo.kind, id: photo.id, message: error instanceof Error ? error.message : "Photo check failed" });
    }
  }
  return counts;
}

function productionDependencies(): Dependencies {
  const db = requireSupabaseAdmin();
  return {
    async list() {
      const photos: LegacyPhoto[] = [];
      for (const kind of ["primary", "gallery"] as const) {
        const table = kind === "primary" ? "social_post_media" : "social_post_extra_photos";
        const id = kind === "primary" ? "id" : "media_id";
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await db.from(table).select("*").eq("legacy_screening_cohort", true)
            .order(id).range(offset, offset + 499);
          if (error) throw error;
          for (const row of data ?? []) {
            const mediaId = "id" in row ? row.id : row.media_id;
            const legacy = row as typeof row & { legacy_screening_pending: boolean };
            photos.push({ kind, id: mediaId, objectKey: row.object_key, sha256: row.sha256, pending: legacy.legacy_screening_pending, approved: row.moderation_state === "approved" });
          }
          if (!data || data.length < 500) break;
        }
      }
      return photos;
    },
    async download(photo) {
      const image = await downloadUploadedImageObject(photo.objectKey);
      if (!image) throw new Error(`Photo unavailable: ${photo.id}`);
      const bytes = Buffer.from(image.bytes);
      if (createHash("sha256").update(bytes).digest("hex") !== photo.sha256) throw new Error(`Photo changed: ${photo.id}`);
      return bytes;
    },
    check: checkSocialImage,
    async finish(photo, outcome) {
      const patch = { legacy_screening_pending: false,
        moderation_state: outcome === "hidden" ? "needs_review" : "approved" };
      const query = photo.kind === "primary"
        ? db.from("social_post_media").update(patch).eq("id", photo.id)
        : db.from("social_post_extra_photos").update(patch).eq("media_id", photo.id);
      const { data, error } = await query.eq("object_key", photo.objectKey).eq("sha256", photo.sha256)
        .eq("moderation_state", "approved").eq("legacy_screening_pending", true).select();
      if (error) throw error;
      return (data?.length ?? 0) > 0;
    },
  };
}

async function main() {
  if (process.argv.length !== 3 || !["--dry-run", "--apply"].includes(process.argv[2] ?? "")) {
    throw new Error("Choose --dry-run or --apply.");
  }
  const dryRun = process.argv[2] === "--dry-run";
  const counts = await screenLegacyPhotos(productionDependencies(), dryRun);
  process.stdout.write(`${JSON.stringify({ dryRun, ...counts })}\n`);
  if (counts.errors.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Legacy photo check failed"}\n`);
    process.exitCode = 1;
  });
}

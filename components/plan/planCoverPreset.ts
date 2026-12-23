import { vesselArtwork } from "@/components/brand/VesselGlyph";
import { uploadPlanCover, type PlanCoverChange } from "@/lib/planCoverClient";
import { PLAN_COVER_PRESETS } from "@/lib/planCoverPresets";

export { PLAN_COVER_PRESETS } from "@/lib/planCoverPresets";

export type PendingPlanCover =
  | { kind: "file"; file: File }
  | { kind: "preset"; index: number };

async function renderPresetCoverFile(index: number): Promise<File | null> {
  const preset = PLAN_COVER_PRESETS[index] ?? PLAN_COVER_PRESETS[0];
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 800;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = preset.color;
  ctx.fillRect(0, 0, 800, 800);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 100 100">${vesselArtwork(preset.kind, true)}</svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not render the chosen cover."));
      image.src = url;
    });
    ctx.drawImage(image, 80, 80, 640, 640);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return null;
    return new File([blob], `plan-cover-${index}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function uploadPendingPlanCover(
  planId: string,
  pending: PendingPlanCover,
): Promise<PlanCoverChange> {
  if (pending.kind === "file") return uploadPlanCover(planId, pending.file);
  const file = await renderPresetCoverFile(pending.index);
  if (!file) return { ok: false, message: "Could not render the chosen cover. Try again." };
  return uploadPlanCover(planId, file);
}

/** A cover that did not reach a plan that is already saved. */
export type UnsavedPlanCover = { planId: string; cover: PendingPlanCover; message: string };

/** Null once the plan has its cover, or when none was chosen. */
export async function savePendingPlanCover(planId: string, cover: PendingPlanCover | null): Promise<UnsavedPlanCover | null> {
  if (!cover) return null;
  const result = await uploadPendingPlanCover(planId, cover)
    .catch(() => ({ ok: false as const, message: "Could not save the cover photo. Try again." }));
  return result.ok ? null : { planId, cover, message: result.message };
}

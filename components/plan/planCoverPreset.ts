import { vesselArtwork } from "@/components/brand/VesselGlyph";
import { uploadPlanCover, type PlanCoverChange } from "@/lib/planCoverClient";

export type PendingPlanCover =
  | { kind: "file"; file: File }
  | { kind: "preset"; index: number };

export const PLAN_COVER_PRESETS = [
  { name: "beer", kind: "beer", color: "#EC5677" },
  { name: "wine", kind: "wine", color: "#078673" },
  { name: "cocktail", kind: "cocktail", color: "#0B2E28" },
  { name: "alcohol-free", kind: "af", color: "#EC5677" },
  { name: "coffee", kind: "coffee", color: "#078673" },
  { name: "cream beer", kind: "beer", color: "#F0DCCB" },
] as const;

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

export type PendingCoverState = {
  cover: PendingPlanCover | null;
  retryPlanId: string | null;
};

export async function savePendingPlanCover(
  planId: string,
  stateRef: { current: PendingCoverState },
): Promise<void> {
  const { cover } = stateRef.current;
  if (!cover) {
    stateRef.current.retryPlanId = null;
    return;
  }
  const result = await uploadPendingPlanCover(planId, cover);
  if (!result.ok) {
    stateRef.current.retryPlanId = planId;
    throw new Error(`Your crawl was created, but its cover could not be saved: ${result.message}`);
  }
  stateRef.current = { cover: null, retryPlanId: null };
}

export async function finishPendingCoverRetry(
  stateRef: { current: PendingCoverState },
  onComplete: (planId: string) => void,
): Promise<boolean> {
  const retryPlanId = stateRef.current.retryPlanId;
  if (!retryPlanId) return false;
  await savePendingPlanCover(retryPlanId, stateRef);
  onComplete(retryPlanId);
  return true;
}

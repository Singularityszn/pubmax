import { uploadPlanCover, type PlanCoverChange } from "@/lib/planCoverClient";

export type PendingPlanCover =
  | { kind: "file"; file: File }
  | { kind: "preset"; index: number };

export const PLAN_COVER_PRESETS = [
  { emoji: "🍻", from: "#EC5677", to: "#A32A48" },
  { emoji: "🪩", from: "#078673", to: "#0B2E28" },
  { emoji: "🍺", from: "#F0DCCB", to: "#D4B196" },
  { emoji: "🎉", from: "#EC5677", to: "#0B2E28" },
  { emoji: "🎄", from: "#10A38B", to: "#078673" },
  { emoji: "🔥", from: "#1B4B42", to: "#0B2E28" },
] as const;

async function renderPresetCoverFile(index: number): Promise<File | null> {
  const preset = PLAN_COVER_PRESETS[index] ?? PLAN_COVER_PRESETS[0];
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 800;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 800, 800);
  grad.addColorStop(0, preset.from);
  grad.addColorStop(1, preset.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 800, 800);
  ctx.font = "300px Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(preset.emoji, 400, 420);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) return null;
  return new File([blob], `plan-cover-${index}.jpg`, { type: "image/jpeg" });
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

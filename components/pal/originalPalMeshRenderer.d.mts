import type { palHeadTarget } from "@/components/pal/usePalHead3D";
import type { PalModelLook } from "@/lib/palLook";
import type { createPalLook } from "./palModelLook.mjs";

export type PalMeshStatus = "loading" | "ready" | "graphics-unavailable" | "graphics-lost" | "model-unavailable";
/** A look, with the code that draws it. An undressed Pal never downloads that code. */
export type PalDressing = { createPalLook: typeof createPalLook; look: PalModelLook };
export type PalMeshSurface = {
  renderPose(pose: ReturnType<typeof palHeadTarget>, now: number): boolean;
  /** Recolours and dresses the model that is already loaded. */
  dress(dressing: PalDressing): void;
  setYaw(degrees: number): void;
  turnYaw(degrees: number): void;
  /** End a drag in progress and release its pointer capture. */
  endDrag(): void;
  setVisible(visible: boolean): void;
  dispose(): void;
};
export function mountOriginalPalMesh(host: HTMLElement, options: {
  modelUrl: string;
  /** Null draws the original artwork untouched. */
  dressing?: PalDressing | null;
  onStatus(status: PalMeshStatus): void;
}): PalMeshSurface;

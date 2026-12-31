import { palModelLook } from "@/lib/palLook";
import type { PubPalAppearance } from "@/lib/pubPal";
import type { PalDressing } from "./originalPalMeshRenderer.mjs";
import { createPalLook } from "./palModelLook.mjs";

export function palDressing(appearance: PubPalAppearance): PalDressing {
  return { createPalLook, look: palModelLook(appearance) };
}

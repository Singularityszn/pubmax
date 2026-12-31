import type { PalLook, PalModelLook } from "./palLook";

export const PAL_COAT_COLOURS: Record<Exclude<PalLook["coat"], "original">, string>;
export const PAL_GLOW_COLOURS: Record<PalModelLook["glow"], string>;
export const PAL_DRINK_COLOURS: Record<Exclude<PalLook["drink"], "none">, string>;

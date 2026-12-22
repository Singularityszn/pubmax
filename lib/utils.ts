import { clsx, type ClassValue } from "clsx";

/** Join class names. Two utilities for one property both stay, so a caller must not pass one to override a primitive's own. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

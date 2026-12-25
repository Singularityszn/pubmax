import { safeLocalStorage, safeStorageRemove } from "@/lib/safeStorage";

/** The picture of the opening map this browser drew last. public/theme-init.js reads it before the next visit paints. */
export const LAST_MAP_PICTURE_KEY = "pubmax:last-map-picture:v1";

export type LastMapPicture = {
  at: number;
  /** The screen it was taken on. Any other screen lays the map out differently. */
  w: number;
  h: number;
  theme: string;
  /** The map's box on that screen: left, top, width, height. */
  box: [number, number, number, number];
  bearing: number;
  src: string;
};

export function saveLastMapPicture(picture: LastMapPicture): void {
  try {
    safeLocalStorage()?.setItem(LAST_MAP_PICTURE_KEY, JSON.stringify(picture));
  } catch {
    // The store is full. An older picture must not outlive the map it showed.
    safeStorageRemove(safeLocalStorage(), LAST_MAP_PICTURE_KEY);
  }
}

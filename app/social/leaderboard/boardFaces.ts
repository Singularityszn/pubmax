import type { MatesBoardRow } from "@/lib/matesBoard";

// Allocate in handle order so switching periods moves the same faces.
export function boardFaces(rows: MatesBoardRow[]) {
  const result = new Map<string, number>();
  rows.map(row => row.handle).sort().forEach((handle, index) => {
    result.set(handle, 1 + (index % 8));
  });
  return result;
}

/** Face 0 is always the reader's own. */
export function boardFaceImage(face = 0) {
  return `url(/brand/board/pal-${face}.webp)`;
}

import { rubberband } from "@/lib/springAnimate";

export type PhotoView = { scale: number; x: number; y: number };
type Box = { width: number; height: number };

export function clampPhotoView(view: PhotoView, frame: Box, photo: Box): PhotoView {
  const scale = Math.max(1, Math.min(4, view.scale));
  const fit = Math.min(frame.width / photo.width, frame.height / photo.height);
  const maxX = Math.max(0, (photo.width * fit * scale - frame.width) / 2);
  const maxY = Math.max(0, (photo.height * fit * scale - frame.height) / 2);
  return { scale, x: Math.max(-maxX, Math.min(maxX, view.x)), y: Math.max(-maxY, Math.min(maxY, view.y)) };
}

/** Zoom about a point measured from the frame's centre, which stays under the finger or cursor. */
export function zoomPhotoView(view: PhotoView, scale: number, point: { x: number; y: number }): PhotoView {
  const next = Math.max(1, Math.min(4, scale));
  const ratio = next / view.scale;
  return { scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}

/** Whether a point measured from the frame's centre lands on the whole, unzoomed photo. */
export function photoCovers(point: { x: number; y: number }, frame: Box, photo: Box): boolean {
  const fit = Math.min(frame.width / photo.width, frame.height / photo.height);
  return Math.abs(point.x) <= (photo.width * fit) / 2 && Math.abs(point.y) <= (photo.height * fit) / 2;
}

export function rubberbandPhotoView(view: PhotoView, frame: Box, photo: Box): PhotoView {
  const bounded = clampPhotoView(view, frame, photo);
  return {
    ...bounded,
    x: frame.width > 0 ? bounded.x + rubberband(view.x - bounded.x, frame.width) : bounded.x,
    y: frame.height > 0 ? bounded.y + rubberband(view.y - bounded.y, frame.height) : bounded.y,
  };
}

export function rawPhotoView(displayed: PhotoView, frame: Box, photo: Box): PhotoView {
  const bounded = clampPhotoView(displayed, frame, photo);
  const raw = (offset: number, dimension: number) => {
    if (dimension <= 0) return 0;
    const magnitude = Math.min(Math.abs(offset), dimension / 2);
    return Math.sign(offset) * magnitude * dimension / (0.55 * (dimension - magnitude));
  };
  return {
    ...bounded,
    x: bounded.x + raw(displayed.x - bounded.x, frame.width),
    y: bounded.y + raw(displayed.y - bounded.y, frame.height),
  };
}

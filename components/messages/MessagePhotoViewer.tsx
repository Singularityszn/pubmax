"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { X, ZoomIn, ZoomOut } from "lucide-react";
import { clampPhotoView, photoCovers, rawPhotoView, rubberbandPhotoView, zoomPhotoView, type PhotoView } from "@/lib/messagePhotoViewer";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { releaseVelocity, springTo } from "@/lib/springAnimate";
import { projectMomentum } from "@/lib/springMotion";

type Point = { x: number; y: number };
type Props = { url: string; alt: string; width: number; height: number; onClose: (byPointer?: boolean) => void; onError: () => void };
const midpoint = (points: Point[]): Point => ({ x: (points[0]!.x + points.at(-1)!.x) / 2, y: (points[0]!.y + points.at(-1)!.y) / 2 });
const FIT: PhotoView = { scale: 1, x: 0, y: 0 };
const TAP_ZOOM = 2.5;
const TAP_MS = 300;
const CLOSE_GUARD_MS = 400;
const TAP_SLOP = 10;
const DOUBLE_TAP_SLOP = 32;
const distance = (points: Point[]): number => points.length < 2 ? 0 : Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y);

/** The second press of a double click on Close would focus and click the chat control underneath. */
function absorbRepeatClick(at: Point) {
  const absorb = (event: globalThis.MouseEvent) => {
    if (Math.hypot(event.clientX - at.x, event.clientY - at.y) > DOUBLE_TAP_SLOP) return;
    if (event.target instanceof Element && event.target.closest(".messagePhotoViewer")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const presses = ["mousedown", "click"] as const;
  presses.forEach(type => window.addEventListener(type, absorb, true));
  window.setTimeout(() => presses.forEach(type => window.removeEventListener(type, absorb, true)), CLOSE_GUARD_MS);
}

export default function MessagePhotoViewer({ url, alt, width, height, onClose, onError }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const hintId = useId();
  const stage = useRef<HTMLDivElement>(null);
  useDismissOnEscape(true, onClose, dialog, true);
  const image = useRef<HTMLImageElement>(null);
  const view = useRef<PhotoView>(FIT);
  const displayed = useRef<PhotoView>(FIT);
  const pointers = useRef(new Map<number, Point>());
  const start = useRef({ points: [] as Point[], view: { scale: 1, x: 0, y: 0 } });
  const sample = useRef({ view: { scale: 1, x: 0, y: 0 }, time: 0, velocity: { x: 0, y: 0 } });
  const animations = useRef<Array<() => void>>([]);
  const zoomGoal = useRef<PhotoView | null>(null);
  const press = useRef({ x: 0, y: 0, time: 0, tap: false, mouse: false });
  const lastTap = useRef<(Point & { time: number }) | null>(null);
  const [zoomLevel, setZoomLevel] = useState(100);
  const announceZoom = useCallback(() => setZoomLevel(Math.round(view.current.scale * 100)), []);

  const draw = useCallback((next: PhotoView) => {
    const frame = stage.current;
    if (!frame || !image.current) return;
    view.current = next;
    displayed.current = rubberbandPhotoView(next, frame.getBoundingClientRect(), { width, height });
    const { scale, x, y } = displayed.current;
    image.current.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    frame.dataset.scale = String(scale);
  }, [width, height]);

  const cancelMotion = useCallback(() => {
    animations.current.forEach(cancel => cancel());
    animations.current = [];
  }, []);
  const begin = useCallback((time: number) => {
    start.current = { points: [...pointers.current.values()], view: { ...(pointers.current.size === 2 ? displayed.current : view.current) } };
    sample.current = { view: view.current, time, velocity: { x: 0, y: 0 } };
  }, []);
  const changeView = useCallback((next: PhotoView) => {
    cancelMotion();
    const frame = stage.current;
    if (!frame) return;
    zoomGoal.current = null;
    draw(clampPhotoView(next, frame.getBoundingClientRect(), { width, height }));
    begin(performance.now());
  }, [cancelMotion, draw, begin, width, height]);
  const settle = (velocity: Point) => {
    const frame = stage.current;
    if (!frame) return;
    cancelMotion();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const target = clampPhotoView({ ...view.current,
      x: projectMomentum(view.current.x, reduced ? 0 : velocity.x, 0.998),
      y: projectMomentum(view.current.y, reduced ? 0 : velocity.y, 0.998),
    }, frame.getBoundingClientRect(), { width, height });
    for (const axis of ["x", "y"] as const) {
      animations.current.push(springTo(view.current[axis], velocity[axis] * 1000, target[axis],
        { response: 0.34, dampingRatio: 1 },
        value => draw({ ...view.current, [axis]: value }), () => {}));
    }
  };

  const fromCentre = useCallback((x: number, y: number): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: x - rect.left - rect.width / 2, y: y - rect.top - rect.height / 2 };
  }, []);
  const glideTo = (target: PhotoView) => {
    cancelMotion();
    const from = view.current;
    zoomGoal.current = target;
    setZoomLevel(Math.round(target.scale * 100));
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    animations.current.push(springTo(0, 0, 1, { response: 0.32, dampingRatio: 1 },
      t => draw({ scale: mix(from.scale, target.scale, t), x: mix(from.x, target.x, t), y: mix(from.y, target.y, t) }),
      () => { draw(target); zoomGoal.current = null; }));
  };
  const toggleZoom = (point: Point) => {
    const frame = stage.current;
    if (!frame) return;
    const zoomed = (zoomGoal.current ?? view.current).scale > 1;
    glideTo(zoomed ? FIT : clampPhotoView(zoomPhotoView(view.current, TAP_ZOOM, point), frame.getBoundingClientRect(), { width, height }));
  };

  useEffect(() => {
    const element = dialog.current;
    const overflow = document.documentElement.style.overflow;
    try { element?.showModal(); element?.focus({ preventScroll: true }); document.documentElement.style.overflow = "hidden"; }
    catch { onError(); }
    const resize = () => changeView(view.current);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      changeView(zoomPhotoView(view.current, view.current.scale * Math.exp(-event.deltaY * 0.01), fromCentre(event.clientX, event.clientY)));
      announceZoom();
    };
    window.addEventListener("resize", resize);
    element?.addEventListener("wheel", wheel, { passive: false });
    return () => { cancelMotion(); element?.close(); document.documentElement.style.overflow = overflow; window.removeEventListener("resize", resize); element?.removeEventListener("wheel", wheel); };
  }, [changeView, cancelMotion, onError, announceZoom, fromCentre]);

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointers.current.size === 2) return;
    cancelMotion();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size > 0) press.current.tap = false;
    else press.current = { x: event.clientX, y: event.clientY, time: event.timeStamp, tap: true, mouse: event.pointerType === "mouse" };
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    begin(event.timeStamp);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > TAP_SLOP) press.current.tap = false;
    if (!press.current.tap) zoomGoal.current = null;
    const current = [...pointers.current.values()];
    const initial = start.current;
    const before = midpoint(initial.points);
    const after = midpoint(current);
    const ratio = current.length === 2 ? distance(current) / Math.max(1, distance(initial.points)) : 1;
    const scale = Math.max(1, Math.min(4, initial.view.scale * ratio));
    const applied = scale / initial.view.scale;
    const rect = event.currentTarget.getBoundingClientRect();
    const next = { scale,
      x: after.x - rect.left - rect.width / 2 - (before.x - rect.left - rect.width / 2 - initial.view.x) * applied,
      y: after.y - rect.top - rect.height / 2 - (before.y - rect.top - rect.height / 2 - initial.view.y) * applied,
    };
    draw(current.length === 2 ? rawPhotoView(next, rect, { width, height }) : next);
    const elapsed = event.timeStamp - sample.current.time;
    if (elapsed > 0) {
      sample.current = { view: view.current, time: event.timeStamp, velocity: {
        x: (view.current.x - sample.current.view.x) / elapsed,
        y: (view.current.y - sample.current.view.y) / elapsed,
      } };
    }
  };
  const tapUp = (event: PointerEvent<HTMLDivElement>): boolean => {
    const tapped = event.type === "pointerup" && press.current.tap && event.timeStamp - press.current.time < TAP_MS;
    const previous = lastTap.current;
    lastTap.current = null;
    if (!tapped) return false;
    if (previous && press.current.time - previous.time < TAP_MS
      && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < DOUBLE_TAP_SLOP) {
      toggleZoom(fromCentre(event.clientX, event.clientY));
      return true;
    }
    lastTap.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    if (!zoomGoal.current) return false;
    glideTo(zoomGoal.current);
    return true;
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (event.type === "pointerup" && previous && (previous.x !== event.clientX || previous.y !== event.clientY)) pointerMove(event);
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size > 0) { begin(event.timeStamp); announceZoom(); return; }
    if (tapUp(event)) return;
    settle({
      x: event.type === "pointerup" ? releaseVelocity(sample.current.velocity.x, sample.current.time, event.timeStamp) : 0,
      y: event.type === "pointerup" ? releaseVelocity(sample.current.velocity.y, sample.current.time, event.timeStamp) : 0,
    });
    announceZoom();
  };
  const zoom = (amount: number) => { changeView(zoomPhotoView(view.current, view.current.scale + amount, { x: 0, y: 0 })); announceZoom(); };
  const reset = () => { changeView(FIT); announceZoom(); };
  const closeFrom = (event: MouseEvent<HTMLElement>) => {
    const byPointer = event.detail > 0;
    if (byPointer) absorbRepeatClick({ x: event.clientX, y: event.clientY });
    onClose(byPointer);
  };
  const clickBeside = (event: MouseEvent<HTMLDivElement>) => {
    if (!press.current.mouse || !press.current.tap || view.current.scale > 1) return;
    if (!photoCovers(fromCentre(event.clientX, event.clientY), event.currentTarget.getBoundingClientRect(), { width, height })) closeFrom(event);
  };
  const keyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (key === "+" || key === "=") zoom(0.5);
    else if (key === "-") zoom(-0.5);
    else if (key === "0" || key === "Home") reset();
    else if (key.startsWith("Arrow")) changeView({ ...view.current, x: view.current.x + (key === "ArrowLeft" ? 40 : key === "ArrowRight" ? -40 : 0), y: view.current.y + (key === "ArrowUp" ? 40 : key === "ArrowDown" ? -40 : 0) });
    else return;
    event.preventDefault();
  };
  const zoomed = zoomLevel > 100;

  return <dialog ref={dialog} className="messagePhotoViewer" tabIndex={-1} aria-label="Photo viewer" aria-describedby={hintId} onKeyDown={keyDown}
    onClose={() => { if (!dialog.current?.open) onClose(); }} onClick={event => event.stopPropagation()}>
    <p id={hintId} className="sr-only">Double tap or pinch to zoom, then drag to move. On a keyboard, use plus, minus, 0 and the arrow keys.</p>
    <output className="sr-only" aria-label="Photo zoom" aria-live="polite">{zoomLevel}%</output>
    <div ref={stage} className="messagePhotoViewerStage" data-scale="1" data-zoomed={zoomed || undefined}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={pointerUp} onClick={clickBeside}>
      {/* eslint-disable-next-line @next/next/no-img-element -- authorised local photo bytes */}
      <img ref={image} className="messagePhotoViewerImage" src={url} alt={alt} draggable={false} />
    </div>
    <div className="messagePhotoViewerActions">
      <button type="button" className="messagePhotoViewerZoom" onClick={() => toggleZoom({ x: 0, y: 0 })} aria-label={zoomed ? "Show whole photo" : "Zoom in"}>
        {zoomed ? <ZoomOut size={20} aria-hidden="true" /> : <ZoomIn size={20} aria-hidden="true" />}
      </button>
      <button type="button" className="messagePhotoViewerClose" onClick={closeFrom} aria-label="Close photo"><X size={ICON_SIZE.large} aria-hidden="true" /></button>
    </div>
  </dialog>;
}

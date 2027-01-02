import { useRef, type MouseEvent } from "react";

const DOUBLE_TAP_MS = 400;
const SAME_SPOT_PX = 24;
type Tap = { at: number; x: number; y: number; on: Element };

/** What the control acts on, when the same words can mean another pub. */
const target = (element: Element) => element.getAttribute("data-tap-target");
const control = (element: Element) => element.closest("button, a, label, summary, input, select") ?? element;

/**
 * For onClickCapture. The first tap of a double tap can remove its own button, so the
 * second one lands on whatever was under it. This drops that second tap.
 * A tap time is used because iOS never reports a click count above one.
 */
export function useFallThroughTap() {
  const last = useRef<Tap | null>(null);
  return (event: MouseEvent) => {
    if (!event.detail || !(event.target instanceof Element)) return;
    const tap = { at: event.timeStamp, x: event.clientX, y: event.clientY, on: control(event.target) };
    const first = last.current;
    last.current = tap;
    if (!first || first.on.isConnected || tap.at - first.at > DOUBLE_TAP_MS) return;
    if (Math.hypot(tap.x - first.x, tap.y - first.y) > SAME_SPOT_PX) return;
    // The same control, drawn again, is what the person meant to tap.
    if (first.on.tagName === tap.on.tagName && first.on.textContent === tap.on.textContent
      && target(first.on) === target(tap.on)) return;
    event.preventDefault();
    event.stopPropagation();
  };
}

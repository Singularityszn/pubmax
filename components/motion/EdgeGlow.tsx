"use client";

import { createPortal } from "react-dom";

import "./motion.css";

/** Light around the edge of the screen while a long answer is on its way. The words beside it say what is happening. */
export default function EdgeGlow({ on }: { on: boolean }) {
  return on ? createPortal(<div className="edgeGlow" aria-hidden="true" />, document.body) : null;
}

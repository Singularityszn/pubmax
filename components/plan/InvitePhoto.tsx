"use client";

import { type ReactNode, useState } from "react";
import VibesPoster from "@/components/plan/VibesPoster";

export default function InvitePhoto({ children, className, fallback }: { children: ReactNode; className: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  function checkPicture(frame: HTMLDivElement | null) {
    // A preloaded image can fail before React attaches the error handler.
    const image = frame?.querySelector("img");
    if (image?.complete && image.naturalWidth === 0) setFailed(true);
  }
  return children && !failed ? (
    <div ref={checkPicture} className={className} onErrorCapture={() => setFailed(true)}>{children}</div>
  ) : (
    <div className={className} data-illustration="">{fallback ?? <VibesPoster />}</div>
  );
}

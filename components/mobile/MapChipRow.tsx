"use client";

import type { ReactNode } from "react";

/** One sideways-scrolling row of map chips (#3913). */
export function MapChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mapChipRow" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A chip that turns one filter on or off. */
export function MapChip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="mapChip" aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

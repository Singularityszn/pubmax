"use client";

import type { ReactNode } from "react";

export function MapChipRow({ label, children, endAction }: {
  label: string;
  children: ReactNode;
  endAction?: ReactNode;
}) {
  return (
    <div
      className="mapChipRow"
      role="group"
      aria-label={label}
      onFocus={event => {
        if (event.target.matches(":focus-visible")) {
          event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }}
    >
      <div className="mapChipStrip">{children}</div>
      {endAction}
    </div>
  );
}

/** A chip that turns one filter on or off. */
export function MapChip({
  pressed,
  onClick,
  tone,
  label,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  /** "lens" paints the pressed chip amber, so a lens reads apart from a filter. */
  tone?: "lens";
  label?: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className="mapChip" data-tone={tone} aria-pressed={pressed} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

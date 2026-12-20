import * as React from "react";
import { clsx } from "clsx";
import "./tabs.css";

// The venue card's tab strip hydrates on a cold map, so this module stays
// clear of tailwind-merge. Its own class is never a Tailwind utility, so
// joining is all `className` needs here.
export function TabButton({ selected, variant = "segment", className, onKeyDown, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  selected: boolean;
  variant?: "segment" | "venue" | "switch";
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return <button type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className={clsx(`tabButton--${variant}`, className)} onKeyDown={(event) => {
    onKeyDown?.(event);
    moveTablistFocus(event);
  }} {...props} />;
}

/**
 * The keyboard half of every tab row in the app (WAI-ARIA tabs pattern): the
 * row is ONE tab stop, Left and Right move along it and wrap, Home and End jump
 * to its ends. A hand-rolled `role="tablist"` pairs this with a roving
 * `tabIndex` (the selected tab 0, the rest -1) rather than restating the
 * arithmetic. `activate: false` moves focus alone and leaves Enter or Space to
 * choose, for a row whose every choice is a navigation or a fetch.
 */
export function moveTablistFocus(event: React.KeyboardEvent<HTMLElement>, { activate = true }: { activate?: boolean } = {}): void {
  if (event.defaultPrevented || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = [...event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []];
  const current = tabs.indexOf(event.currentTarget);
  if (current < 0) return;
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  tabs[next]?.focus();
  if (activate) tabs[next]?.click();
}

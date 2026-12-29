"use client";

import { useEffect, useRef } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { X } from "lucide-react";
import Kicker from "@/components/ui/kicker";
import { CHOOSE_AREA_OPENING_HEADING, MAP_SHEET_TITLES } from "@/lib/mobileShell";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";

import "./chooseAreaSheet.css";

export function AreaSheetWait({ children }: { children: string }) {
  return <div className="areaSheetWait" role="status">{children}</div>;
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * The desktop shape of the same picker. It is a centred modal over a scrim
 * rather than a panel anchored to a visible trigger, so it owes more than the
 * outside dismiss it shipped with: Escape (lib/useDismissOnEscape.ts), focus
 * moved in on open and handed back on close, a named Close, and a Tab cycle
 * that keeps the keyboard inside the dialog it just covered the map with. The
 * phone path gets all of that from Sheet; this one had none of it.
 */
export function ChooseAreaDesktopDialog({
  open,
  opening = false,
  area = false,
  onClose,
  children,
}: {
  open: boolean;
  area?: boolean;
  /** The arrival card opened this dialog as the opening flow's area step. */
  opening?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDismissOnEscape(open, onClose, dialogRef, false, false, true);

  useEffect(() => {
    if (!open) return;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open) dialogRef.current?.focus();
  }, [area, open]);

  if (!open) return null;

  const cycleTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const node = dialogRef.current;
    if (!node) return;
    const stops = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) => element.offsetParent !== null || element === node,
    );
    if (stops.length === 0) return;
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === node)) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button
        type="button"
        className="chooseAreaDesktopScrim"
        aria-label={area ? "Close area" : "Close choose area"}
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="chooseAreaDesktop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="choose-area-desktop-title"
        tabIndex={-1}
        onKeyDown={cycleTab}
      >
        <div className="chooseAreaDesktopHead">
          <div className="chooseAreaDesktopHeading">
            {opening ? <Kicker>{CHOOSE_AREA_OPENING_HEADING.kicker}</Kicker> : null}
            <h2
              id="choose-area-desktop-title"
              className="chooseAreaSectionTitle chooseAreaDesktopTitle"
            >
              {area ? MAP_SHEET_TITLES.area : opening ? CHOOSE_AREA_OPENING_HEADING.title : MAP_SHEET_TITLES["choose-area"]}
            </h2>
          </div>
          <button
            type="button"
            className="chooseAreaDesktopClose"
            aria-label={area ? "Close area" : "Close choose area"}
            onClick={onClose}
          >
            <X size={ICON_SIZE.control} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </>
  );
}

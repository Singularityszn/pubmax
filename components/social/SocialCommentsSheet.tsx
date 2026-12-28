"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import { useKeyboardInset } from "@/lib/keyboardInset";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

import "./socialCommentsSheet.css";

/** Comments over the feed or a reel. It stays mounted while closed, so an unsent comment survives. */
export default function SocialCommentsSheet({ open, opener, onClose, children }: {
  open: boolean;
  /** Named, not read from the page: Safari does not focus a button on click. */
  opener: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const keyboardInset = useKeyboardInset();
  useFocusTrap(open, sheet, "strict-modal", opener);
  useDismissOnEscape(open, onClose, sheet);

  useEffect(() => {
    if (!open) return;
    back.current?.focus({ preventScroll: true });
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = previous; };
  }, [open]);

  return createPortal(
    <div ref={sheet} className="socialCommentsSheet" role="dialog" aria-modal="true" aria-labelledby={titleId} hidden={!open}
      style={{ paddingBottom: keyboardInset || undefined }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="socialCommentsSheet__panel">
        <header>
          <button ref={back} type="button" aria-label="Close comments" onClick={onClose}><ArrowLeft size={ICON_SIZE.control} aria-hidden="true" /></button>
          <h2 id={titleId}>Comments</h2>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

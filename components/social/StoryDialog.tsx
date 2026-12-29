"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { useDismissOnEscape } from "@/lib/useDismissOnEscape";

export default function StoryDialog({ label, className, onClose, returnFocus, captureEscape = false, children }: {
  label: string;
  className: string;
  onClose: () => void;
  captureEscape?: boolean;
  returnFocus?: () => HTMLElement | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Android Back arrives as Escape on the window, which a native dialog never hears.
  useDismissOnEscape(true, onClose, ref, captureEscape);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-story-initial-focus]")?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      root.style.overflow = overflow;
      const target = returnFocus ? returnFocus() : opener;
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    };
  }, [returnFocus]);

  return <dialog ref={ref} aria-label={label} className={className}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>{children}</dialog>;
}

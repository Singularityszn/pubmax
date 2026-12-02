"use client";

import { useEffect, useRef, type ReactNode } from "react";

export default function StoryDialog({ label, className, onClose, children }: {
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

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
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return <dialog ref={ref} aria-label={label} className={className}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>{children}</dialog>;
}

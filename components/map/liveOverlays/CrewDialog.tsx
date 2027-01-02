"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialogEntry } from "@/lib/useDialogEntry";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

export default function CrewDialog({ label, onDismiss, children, picker = false }: {
  label: string;
  onDismiss: () => void;
  children: ReactNode;
  picker?: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const leave = useDialogEntry(true, onDismiss);
  useDismissOnEscape(true, leave, panel, false, false, true);
  useFocusTrap(true, panel, "strict-modal");
  useEffect(() => { panel.current?.focus(); }, []);
  return createPortal(
    <div className="crewLive__backdrop" onClick={(event) => {
      if (event.target === event.currentTarget) leave();
    }}>
      <section ref={panel} className={picker ? "crewLive__people crewLive__picker" : "crewLive__people"}
        role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <strong>{label}</strong>
        {children}
      </section>
    </div>,
    document.body,
  );
}

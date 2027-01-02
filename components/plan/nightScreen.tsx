"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { Armchair, ArrowLeft, ChevronRight, X, type LucideIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";

import { IconButton } from "@/components/ui/icon-button";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";

import "./nightScreen.css";

/** One night, one picture, one primary action. A phone stacks them; a wide screen sets them side by side. */
export function NightScreen({ back, status, art, lead, title, titleRef, children, actions }: {
  back: { href: string; label: string };
  status?: { icon: LucideIcon; label: string };
  art: ReactNode;
  /** Whose night it is, above the title. */
  lead?: ReactNode;
  title: ReactNode;
  /** Set when focus returns to the title after a choice. */
  titleRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const StatusIcon = status?.icon;
  return (
    <section className="nightScreen">
      <div className="nightScreen__top">
        <Link<string> className="nightScreen__back" href={back.href as Route} prefetch={false}><ArrowLeft size={ICON_SIZE.inline} aria-hidden="true" />{back.label}</Link>
        {status && StatusIcon ? <span className="nightScreen__status"><StatusIcon size={16} aria-hidden="true" />{status.label}</span> : null}
      </div>
      <div className="nightScreen__panel">
        <div className="nightScreen__art">{art}</div>
        <div className="nightScreen__content">
          {lead ? <div className="nightScreen__lead">{lead}</div> : null}
          <h1 className="nightScreen__title" ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h1>
          {children}
          {actions ? <div className="nightScreen__actions">{actions}</div> : null}
        </div>
      </div>
    </section>
  );
}

/** A fact about the night. With `onClick` it opens the sheet that changes it. */
export function NightFact({ icon: Icon, title, detail, onClick, label }: {
  icon: LucideIcon; title: string; detail?: string; onClick?: () => void; label?: string;
}) {
  const inner = (
    <>
      <Icon size={ICON_SIZE.inline} aria-hidden="true" />
      <span className="nightFact__words"><strong>{title}</strong>{detail ? <span>{detail}</span> : null}</span>
      {onClick ? <ChevronRight className="nightFact__more" size={ICON_SIZE.inline} aria-hidden="true" /> : null}
    </>
  );
  return onClick
    ? <button type="button" className="nightFact" onClick={onClick} aria-label={label}>{inner}</button>
    : <div className="nightFact">{inner}</div>;
}

export function NightNote({ icon: Icon, children, tone }: { icon: LucideIcon; children: ReactNode; tone?: "panel" }) {
  return <p className={tone === "panel" ? "nightNote nightNote--panel" : "nightNote"}><Icon size={ICON_SIZE.inline} aria-hidden="true" /><span>{children}</span></p>;
}

/** House faces. They are decoration: nobody picked one. */
export function NightFaces({ count }: { count: number }) {
  return (
    <span className="nightFaces" aria-hidden="true">
      {Array.from({ length: count }, (_, face) => (
        <span className="nightFaces__face" key={face} style={{ backgroundImage: `url(/brand/board/mate-${face % 9}.svg)` }} />
      ))}
    </span>
  );
}

/** The pub and the time, when neither can be changed here. */
export function NightSummary({ pub, when }: { pub: string; when: string }) {
  return <p className="nightScreen__summary"><strong>{pub}</strong><span>{when}</span></p>;
}

const SEATS = 6;

/** Who is going beside the empty chairs. The picture stops at six; the words carry the count. */
export function NightSeats({ going, left }: { going: number; left: number }) {
  const faces = Math.min(going, left ? 4 : SEATS);
  return (
    <div className="nightScreen__seats">
      <NightFaces count={faces} />
      <span className="nightScreen__chairs" aria-hidden="true">
        {Array.from({ length: Math.min(left, SEATS - faces) }, (_, chair) => <span key={chair}><Armchair size={16} /></span>)}
      </span>
      <strong>{going} going</strong>
    </div>
  );
}

/** A sheet from the bottom on a phone, a card in the middle on a wide screen. */
export function NightSheet({ title, onClose, children, actions }: {
  title: string; onClose: () => void; children: ReactNode; actions?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useDismissOnEscape(true, onClose, ref, false, false, true);
  // Close before React detaches the dialog so the browser can return focus to its opener.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // The browser keeps Tab in a modal dialog. A focus trap around the page under it must not move it.
    const keepTab = (event: KeyboardEvent) => { if (event.key === "Tab") event.stopPropagation(); };
    dialog?.addEventListener("keydown", keepTab);
    return () => {
      dialog?.removeEventListener("keydown", keepTab);
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="nightSheet"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="nightSheet__body">
        <div className="nightSheet__head">
          <h2 id={titleId}>{title}</h2>
          <IconButton aria-label="Close" onClick={onClose}><X size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
        </div>
        {children}
        {actions ? <div className="nightScreen__actions">{actions}</div> : null}
      </div>
    </dialog>
  );
}

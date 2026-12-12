"use client";

import { cloneElement, createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth/AuthProvider";
import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import type { DrinkCategory } from "@/lib/drinks";

type Owner = { venueId: string; category: DrinkCategory; accountId: string; revision: number };
type Editor = ReactElement<{ onLogged?: (venueId: string) => void; onDraftChange?: () => void }>;
type Entry = { owner: Owner; host: HTMLDivElement; slot: HTMLElement | null; mobile: boolean; completed: boolean; editor: Editor };
type Handoff = {
  restore: (venueId: string, category: DrinkCategory | null) => boolean;
  attach: (slot: HTMLElement, venueId: string, category: DrinkCategory, editor: Editor) => () => void;
  restrict: (venueId: string | null, category: DrinkCategory | null) => void;
};
const Context = createContext<Handoff | null>(null);

function sameOwner(a: Owner, b: Owner) {
  return a.venueId === b.venueId && a.category === b.category && a.accountId === b.accountId && a.revision === b.revision;
}

export function PriceEditorHandoff({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const accountId = user?.id ?? null;
  const revision = useSyncExternalStore(subscribeProviderIdentityRevision, readProviderAccountRevision, () => 0);
  const entry = useRef<Entry | null>(null);
  const [rendered, setRendered] = useState<Entry | null>(null);
  const handoff = useMemo<Handoff>(() => {
    const ownerFor = (venueId: string, category: DrinkCategory): Owner | null =>
      accountId && revision === readProviderAccountRevision() ? { venueId, category, accountId, revision } : null;
    return {
      restore: (venueId, category) => {
        const owner = category && ownerFor(venueId, category);
        const current = entry.current;
        return Boolean(owner && current && !current.completed && sameOwner(owner, current.owner));
      },
      attach: (slot, venueId, category, editor) => {
        const owner = ownerFor(venueId, category);
        if (!owner) return () => {};
        let current = entry.current;
        if (!current || !sameOwner(owner, current.owner) || (current.completed && current.host.parentElement !== slot)) {
          current = { owner, host: document.createElement("div"), slot: null, mobile: window.matchMedia(MOBILE_MEDIA_QUERY).matches, completed: false, editor };
        }
        current.slot = slot;
        current.mobile = window.matchMedia(MOBILE_MEDIA_QUERY).matches;
        const active = current;
        current.editor = cloneElement(editor, {
          onLogged: (id) => {
            if (entry.current === active) active.completed = true;
            editor.props.onLogged?.(id);
          },
          onDraftChange: () => {
            if (entry.current === active) active.completed = false;
            editor.props.onDraftChange?.();
          },
        });
        if (current.host.parentNode !== slot) slot.appendChild(current.host);
        entry.current = current;
        setRendered({ ...current });
        return () => {
          if (entry.current !== current || current.slot !== slot) return;
          current.slot = null;
          queueMicrotask(() => {
            if (entry.current !== current || current.slot) return;
            if (!current.completed && current.mobile !== window.matchMedia(MOBILE_MEDIA_QUERY).matches) return;
            entry.current = null;
            setRendered(null);
          });
        };
      },
      restrict: (venueId, category) => {
        const current = entry.current;
        if (!current || (current.owner.venueId === venueId && (category === null || current.owner.category === category))) return;
        entry.current = null;
        setRendered(null);
      },
    };
  }, [accountId, revision]);
  useLayoutEffect(() => {
    const current = entry.current;
    if (current && (current.owner.accountId !== accountId || current.owner.revision !== revision)) {
      entry.current = null;
      setRendered(null);
    }
  }, [accountId, revision]);
  const visible = rendered && accountId === rendered.owner.accountId && revision === rendered.owner.revision && revision === readProviderAccountRevision();
  return <Context.Provider value={handoff}>{children}{visible ? createPortal(rendered.editor, rendered.host) : null}</Context.Provider>;
}

export function usePriceEditorHandoff() { return useContext(Context); }

export function PriceEditorSlot({ venueId, category, children }: { venueId: string; category: DrinkCategory; children: Editor }) {
  const handoff = usePriceEditorHandoff();
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!handoff || !slot.current) return;
    return handoff.attach(slot.current, venueId, category, children);
  }, [handoff, venueId, category, children]);
  return <div ref={slot} />;
}

export function useRecoveredPriceFocus(venueId: string, category: DrinkCategory | null) {
  const handoff = usePriceEditorHandoff();
  return useState<{ venueId: string | null; count: number }>(() =>
    handoff?.restore(venueId, category) ? { venueId, count: 1 } : { venueId: null, count: 0 },
  );
}

export function PriceEditorScope({ open = true, venueId, category }: { open?: boolean; venueId: string | null; category: DrinkCategory | null }) {
  const handoff = usePriceEditorHandoff();
  useLayoutEffect(() => { handoff?.restrict(open ? venueId : null, category); }, [handoff, open, venueId, category]);
  return null;
}

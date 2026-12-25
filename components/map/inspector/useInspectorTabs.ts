import { useCallback, useLayoutEffect, useRef, useState } from "react";

import type { TabKey } from "@/lib/venueInspectorTabs";

export type TabDef = { key: TabKey; label: string };

export function useInspectorTabs(
  initialTab: TabKey,
  venueId: string,
  TABS: TabDef[],
  resetRequest = 0,
) {
  // Active tab is local state, seeded from the resolved request.
  // Like presence above, the panel isn't remounted between venues, so a stale
  // tab could linger - React's adjust-state-during-render pattern resets it when
  // the venue id, the resolved tab or `resetRequest` changes (mirrors
  // presenceVenueId). `resetRequest` is the getting-home request count: that
  // request resolves to "overview", the same tab a plain open resolves to, so
  // only a new count lands a sheet already open on another tab back on the
  // Overview. Re-renders keep the reader's tab while it remains available.
  // NEVER setState in an effect here (react-hooks/set-state-in-effect is an
  // error in this repo).
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [focusRequest, setFocusRequest] = useState<{ tab: TabKey; recoverFrom?: Element | null } | null>(null);
  const tabKey = `${venueId}:${initialTab}:${resetRequest}`;
  const [tabResetKey, setTabResetKey] = useState(tabKey);
  if (tabResetKey !== tabKey) {
    setTabResetKey(tabKey);
    setTab(initialTab);
  }
  if (!TABS.some((item) => item.key === tab)) {
    setTab("overview");
    setFocusRequest({ tab: "overview", recoverFrom: typeof document === "undefined" ? null : document.activeElement });
  }

  // Refs to the tab buttons so arrow keys can move focus as selection moves
  // (roving tabindex / APG tabs pattern).
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
    overview: null,
    pints: null,
    menu: null,
    story: null,
  });

  // A short panel can clamp the scroll with the pub name under the close button.
  // Keep room for the row below the title at the reader's chosen sheet height.
  useLayoutEffect(() => {
    if (tab === "overview") return;
    const strip = tabRefs.current[tab]?.closest('[role="tablist"]');
    const body = strip?.closest<HTMLElement>(".mobileSharedSheetBody");
    const content = strip?.closest<HTMLElement>(".venueInspector");
    if (!strip || !body || !content) return;
    const reveal = () => {
      const height = body.clientHeight;
      if (!height || body.scrollHeight <= height) return;
      const style = getComputedStyle(body);
      const inset = parseFloat(style.scrollPaddingTop) || 0;
      const rowTop = strip.getBoundingClientRect().top - inset;
      const target = body.scrollTop + rowTop - body.getBoundingClientRect().top;
      const room = height + rowTop - content.getBoundingClientRect().top - parseFloat(style.paddingBottom);
      content.style.minHeight = `${Math.ceil(room)}px`;
      body.scrollTop = target;
    };
    reveal();
    // Setting the minimum height can itself resize the observed panel.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    });
    const onFocusIn = (event: FocusEvent) => {
      if (!strip.contains(event.target as Node)) stop();
    };
    const stop = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      body.removeEventListener("pointerdown", stop);
      body.removeEventListener("wheel", stop);
      body.removeEventListener("keydown", stop);
      body.removeEventListener("focusin", onFocusIn);
    };
    observer.observe(content);
    observer.observe(body);
    body.addEventListener("pointerdown", stop, { passive: true });
    body.addEventListener("wheel", stop, { passive: true });
    body.addEventListener("keydown", stop);
    body.addEventListener("focusin", onFocusIn);
    return () => {
      stop();
      content.style.removeProperty("min-height");
    };
  }, [tab, venueId]);

  useLayoutEffect(() => {
    if (!focusRequest) return;
    const { recoverFrom } = focusRequest;
    if (recoverFrom === undefined || (recoverFrom && (!recoverFrom.isConnected || recoverFrom.closest("[hidden]")))) {
      tabRefs.current[focusRequest.tab]?.focus();
    }
  }, [focusRequest]);

  const selectTab = useCallback(
    (next: TabKey) => {
      setTab(next);
      setFocusRequest({ tab: next });
    },
    [],
  );

  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, current: TabKey) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = TABS.findIndex((t) => t.key === current);
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next =
      event.key === "Home" ? TABS[0] : event.key === "End" ? TABS[TABS.length - 1] : TABS[(index + delta + TABS.length) % TABS.length];
    if (next) selectTab(next.key);
  }

  return { tab, selectTab, onTabKeyDown, tabRefs };
}

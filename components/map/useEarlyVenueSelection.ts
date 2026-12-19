import { useEffect, useLayoutEffect, useRef } from "react";
import { resolveVenueTab, type TabKey } from "@/lib/venueInspectorTabs";
import { warmVenueDetail } from "@/lib/warmVenueDetail";
import { getOpenEarlyDetail } from "./getOpenEarlyDetail";

export function useEarlyVenueSelection(selectVenue: (id: string, tab: TabKey) => void, cancelAutomaticCamera: () => void): void {
  const actions = useRef({ selectVenue, cancelAutomaticCamera });
  useLayoutEffect(() => {
    actions.current = { selectVenue, cancelAutomaticCamera };
  }, [selectVenue, cancelAutomaticCamera]);
  useEffect(() => {
    if (!document.querySelector(".mapEarly")) return;
    let focusObserver: MutationObserver | undefined;
    let activeId = "";
    let disposed = false;
    let loading = "";
    let ready = "";
    const focusVenue = (id: string, onTab: boolean) => {
      const sheet = Array.from(document.querySelectorAll<HTMLElement>(".venueInspector")).find((node) => node.dataset.venueId === id);
      const mobile = sheet?.closest<HTMLElement>(".mobileSharedSheet");
      const titleId = mobile?.getAttribute("aria-labelledby");
      const target = onTab ? sheet?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        : titleId ? document.getElementById(titleId) : sheet?.querySelector<HTMLElement>(".venueHeroName h3");
      if (!target) return;
      target.focus({ preventScroll: true });
      if (document.activeElement === target) focusObserver?.disconnect();
    };
    const reconcile = () => {
      const detail = getOpenEarlyDetail();
      const id = detail?.dataset.venueId ?? "";
      if (!detail || !id) { activeId = ""; return; }
      if (id !== activeId) {
        activeId = id;
        actions.current.cancelAutomaticCamera();
      }
      const section = detail.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')?.dataset.section;
      const tab = resolveVenueTab(section ?? "", undefined);
      const key = id + "/" + tab;
      // The reader can close, switch pubs or change tabs while a chunk is in flight.
      if (ready !== key && detail.querySelector(".mapEarlyActions")) {
        if (loading === key) return;
        loading = key;
        void Promise.all([
          warmVenueDetail(id),
          import("@/components/map/VenueInspector"),
          tab === "menu" ? import("./inspector/VenueMenuTab") : null,
          tab === "pints" ? import("./inspector/VenuePintsTab") : null,
        ]).then(() => {
          if (disposed || loading !== key) return;
          ready = key;
          loading = "";
          reconcile();
        }).catch(() => { if (loading === key) loading = ""; });
        return;
      }
      if (document.documentElement.dataset.mapPreview !== "done") return;
      activeId = "";
      const onTab = detail.contains(document.activeElement) && document.activeElement?.getAttribute("role") === "tab";
      detail.hidePopover();
      focusObserver?.disconnect();
      focusObserver = new MutationObserver(() => focusVenue(id, onTab));
      focusObserver.observe(document.body, { childList: true, subtree: true });
      actions.current.selectVenue(id, tab);
      focusVenue(id, onTab);
    };
    document.addEventListener("toggle", reconcile, true);
    const previewObserver = new MutationObserver(reconcile);
    previewObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-map-preview"] });
    document.documentElement.dataset.earlyMapHandler = "ready";
    reconcile();
    return () => {
      disposed = true;
      focusObserver?.disconnect();
      previewObserver.disconnect();
      document.removeEventListener("toggle", reconcile, true);
      delete document.documentElement.dataset.earlyMapHandler;
    };
  }, []);
}

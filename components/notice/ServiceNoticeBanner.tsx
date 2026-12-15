"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";

import { IconButton } from "@/components/ui/icon-button";
import { DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { readPreferredCity, subscribePreferredCity } from "@/lib/cityPreference";
import { ICON_SIZE } from "@/lib/iconScale";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";
import { readServiceNotice } from "@/lib/serviceNotice";

import "./serviceNotice.css";

const CLOSED_NOTICE_KEY = "pubmax:serviceNoticeClosed:v1";
const LONGEST_TIMER_MS = 2_147_483_647;

const subscribeNothing = () => () => {};

// The map publishes its top chrome edge on the root (MapToolbar on a desktop,
// MobileMapShell on a phone). The notice waits for it, so it paints once, in
// its final place, instead of jumping when the map arrives.
function subscribeRootStyle(onChange: () => void): () => void {
  // A ResizeObserver publishes the dock. Updating React during delivery can resize the open sheet.
  let frame: number | null = null;
  const observer = new MutationObserver(() => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      onChange();
    });
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
  };
}

function readMapDockReady(): boolean {
  const style = document.documentElement.style;
  return Boolean(style.getPropertyValue("--map-toolbar-bottom") || style.getPropertyValue("--mobile-map-chrome-bottom"));
}

function isMapPath(pathname: string | null): boolean {
  return pathname === "/map" || Boolean(pathname?.startsWith("/map/"));
}

// A map URL names its city before the map stores it as the preferred city.
function mapPathCity(pathname: string | null): CityId | null {
  if (pathname === "/map") return "london";
  const segment = /^\/map\/([^/]+)/.exec(pathname ?? "")?.[1];
  return segment ? parseCityId(segment) : null;
}

function closeNotice(id: string): void {
  try {
    safeLocalStorage()?.setItem(CLOSED_NOTICE_KEY, id);
  } catch {
    // A blocked store keeps the notice closed for this page only.
  }
}

// A content page leaves room at its foot for the notice's real height, which
// grows with large text.
function publishNoticeHeight(node: HTMLDivElement | null) {
  if (!node || typeof ResizeObserver === "undefined") return;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    root.style.setProperty("--service-notice-h", `${Math.ceil(node.getBoundingClientRect().height)}px`);
  });
  observer.observe(node);
  return () => {
    observer.disconnect();
    root.style.removeProperty("--service-notice-h");
  };
}

// Rendered after hydration only: the clock and the stored city decide it, and
// the server knows neither. It is fixed and docks clear of the nav and the map
// controls (serviceNotice.css), so it moves nothing.
export default function ServiceNoticeBanner() {
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const pathname = usePathname();
  const preferredCity = useSyncExternalStore(subscribePreferredCity, readPreferredCity, () => null);
  const city = mapPathCity(pathname) ?? preferredCity ?? DEFAULT_CITY_ID;
  const onMap = isMapPath(pathname);
  const [closedId, setClosedId] = useState<string | null>(null);
  const [, setExpiredAt] = useState(0);

  const notice = hydrated ? readServiceNotice(city) : null;
  const until = notice?.until;

  useEffect(() => {
    if (!until) return;
    const wait = Date.parse(until) - Date.now();
    if (wait > LONGEST_TIMER_MS) return;
    const timer = window.setTimeout(() => setExpiredAt(Date.now()), Math.max(wait, 0));
    return () => window.clearTimeout(timer);
  }, [until]);

  const visible = notice !== null && notice.id !== closedId
    && safeStorageGet(safeLocalStorage(), CLOSED_NOTICE_KEY) !== notice.id;
  const mapDockReady = useSyncExternalStore(
    visible && onMap ? subscribeRootStyle : subscribeNothing,
    readMapDockReady,
    () => false,
  );
  if (!visible || (onMap && !mapDockReady)) return null;

  return (
    <div
      ref={publishNoticeHeight}
      className="serviceNotice"
      data-dock={onMap ? "map" : "page"}
      data-tone={notice.tone}
      role={notice.tone === "warning" ? "alert" : "status"}
    >
      <span className="serviceNoticeDot" aria-hidden="true" />
      <p className="serviceNoticeText">{notice.text}</p>
      <IconButton
        variant="ghost"
        type="button"
        aria-label="Close notice"
        onClick={() => {
          closeNotice(notice.id);
          setClosedId(notice.id);
        }}
      >
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </IconButton>
    </div>
  );
}

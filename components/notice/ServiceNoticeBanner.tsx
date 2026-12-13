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

// Rendered after hydration only: the clock and the stored city decide it, and
// the server knows neither. It is fixed over the chrome, so it moves nothing.
export default function ServiceNoticeBanner() {
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const pathname = usePathname();
  const preferredCity = useSyncExternalStore(subscribePreferredCity, readPreferredCity, () => null);
  const city = mapPathCity(pathname) ?? preferredCity ?? DEFAULT_CITY_ID;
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

  if (!notice) return null;
  if (notice.id === closedId || safeStorageGet(safeLocalStorage(), CLOSED_NOTICE_KEY) === notice.id) {
    return null;
  }

  return (
    <div
      className="serviceNotice"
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

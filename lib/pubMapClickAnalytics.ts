import { ANALYTICS_CONSENT_STORAGE_KEY, COOKIELESS_ANALYTICS_ID } from "@/lib/analyticsIdentity";

export const pubMapClickConfig = {
  consentKey: ANALYTICS_CONSENT_STORAGE_KEY,
  anonymousId: COOKIELESS_ANALYTICS_ID,
  allowBot: process.env.NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT === "1",
};

type MapClickWindow = Window & {
  __pubmaxMapClickInstalled?: boolean;
  __pubmaxTrackMapClick?: () => void;
};

// This function also runs inline before the first map link can receive a tap.
// Keep its body self-contained so the server can serialise it without a bundle.
export function installPubMapClickAnalytics(config: typeof pubMapClickConfig): void {
  const win = window as MapClickWindow;
  if (win.__pubmaxMapClickInstalled) return;
  win.__pubmaxMapClickInstalled = true;
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)
      || !event.target.closest('a[data-pub-action="map"]')) return;
    try {
      if (win.__pubmaxTrackMapClick) return win.__pubmaxTrackMapClick();
      const dnt = navigator.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack;
      if (dnt === "1" || dnt === "yes" || (!config.allowBot && navigator.webdriver)
        || localStorage.getItem(config.consentKey) === "denied") return;
      const payload = JSON.stringify({
        name: "pub_map_clicked", props: {}, path: location.pathname,
        anonymousId: config.anonymousId, analyticsConsent: true,
        context: {
          screenWidth: screen.width, screenHeight: screen.height,
          viewportWidth: innerWidth, viewportHeight: innerHeight,
        },
        ts: Date.now(),
      });
      if (typeof navigator.sendBeacon === "function"
        && navigator.sendBeacon("/api/events", new Blob([payload], { type: "application/json" }))) return;
      void fetch("/api/events", {
        method: "POST", headers: { "content-type": "application/json" },
        body: payload, keepalive: true,
      }).catch(() => {});
    } catch { /* A blocked browser API must not delay navigation. */ }
  }, true);
}

export function setHydratedPubMapTracking(track: () => void): void {
  installPubMapClickAnalytics(pubMapClickConfig);
  (window as MapClickWindow).__pubmaxTrackMapClick = track;
}

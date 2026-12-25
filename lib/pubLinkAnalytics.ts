import { ANALYTICS_CONSENT_STORAGE_KEY, COOKIELESS_ANALYTICS_ID } from "@/lib/analyticsIdentity";

export const pubLinkConfig = {
  consentKey: ANALYTICS_CONSENT_STORAGE_KEY,
  anonymousId: COOKIELESS_ANALYTICS_ID,
  allowBot: process.env.NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT === "1",
};

type PubLinkTracker = (name: "pub_map_clicked" | "pub_price_list_clicked" | "pub_menu_clicked" | "pub_cheaper_clicked" | "pub_guide_clicked") => void;
type PubClickWindow = Window & {
  __pubmaxPubClickInstalled?: boolean;
  __pubmaxTrackPubClick?: PubLinkTracker;
};

// This function also runs inline before the first pub link can receive a tap.
// Keep its body self-contained so the server can serialise it without a bundle.
export function installPubLinkAnalytics(config: typeof pubLinkConfig): void {
  const win = window as PubClickWindow;
  if (win.__pubmaxPubClickInstalled) return;
  win.__pubmaxPubClickInstalled = true;
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const action = event.target.closest<HTMLAnchorElement>("a[data-pub-action]")?.dataset.pubAction;
    const name = action === "map" ? "pub_map_clicked"
      : action === "prices" ? "pub_price_list_clicked"
      : action === "menu" ? "pub_menu_clicked"
      : action === "cheaper" ? "pub_cheaper_clicked"
      : action === "guide" ? "pub_guide_clicked" : null;
    if (!name) return;
    try {
      if (win.__pubmaxTrackPubClick) return win.__pubmaxTrackPubClick(name);
      const dnt = navigator.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack;
      if (dnt === "1" || dnt === "yes" || (!config.allowBot && navigator.webdriver)
        || localStorage.getItem(config.consentKey) === "denied") return;
      const payload = JSON.stringify({
        name, props: {}, path: location.pathname,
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

export function setHydratedPubTracking(track: PubLinkTracker): void {
  installPubLinkAnalytics(pubLinkConfig);
  (window as PubClickWindow).__pubmaxTrackPubClick = track;
}

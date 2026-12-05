import { listEnabledCityIds } from "@/lib/cities";
import { readThemeInitSource } from "@/lib/themeInit.server";

const themeEntryCityIds = listEnabledCityIds().join(" ");
const themeInitSource = readThemeInitSource();

// This document bypasses the React layout and its speculative asset fetches.
// The shared pre-paint script owns the decision and falls back to the root
// when the bridge or storage is unavailable. The script is inline, so the
// launch decides before any further request, and the CDN serves this document
// with no function in front (proxy.ts, CDN_CACHED_DOCUMENT_PATHS).
// The refresh comes first, and a scripted replace supersedes it without
// cancelling this document's load: Capacitor iOS treats any failed main-frame
// load, even a cancel, as offline. It fires only when the script never runs,
// and then hands the launch to the root.
export const dynamic = "force-static";
export const revalidate = 3600;

export function GET(): Response {
  return new Response(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="dark">
<title>PUBMAXX</title>
<meta http-equiv="refresh" content="2;url=/">
<script data-entry-cities="${themeEntryCityIds}">${themeInitSource}</script>
</head><body></body></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

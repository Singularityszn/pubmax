import { shareViaNativeSheet, type NativeShareInput, type NativeShareOutcome } from "@/lib/nativeShare";
import { openExternalTab } from "@/lib/openExternalTab";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { isUserCancelledShare } from "@/lib/venueShare";

// The one share flow for night objects (Cycle 2 decision 5): native share
// sheet first — the OS picker is where WhatsApp actually lives on phones —
// with a wa.me deep link as the fallback everywhere the Web Share API is
// missing or fails. Callers hand over the pure artifact text (built in
// lib/shareArtifacts.ts) and react to the outcome; all feature detection and
// window plumbing lives here so call sites can't drift apart again.
//
// Deliberate exception: ShareWithFamilyButton keeps its mailto: fallback —
// that flow is explicitly email-shaped (The Family Table) and documented as
// such in the component.
//
// INSIDE THE NATIVE SHELL THE OS PICKER IS ASKED FIRST. The Web Share API is
// not implemented in the Android System WebView, so `navigator.share` is
// simply absent there and every share in the app became "open WhatsApp".
// lib/nativeShare.ts is the seam that fixes it, and it answers "unavailable"
// off the shell and on every failure, so the web path below - navigator.share,
// then wa.me - is unchanged for every browser.

export type ShareOutcome =
  // navigator.share resolved — the user picked an app from the sheet.
  | "shared"
  // The user dismissed the native sheet; not a failure, do nothing loud.
  | "cancelled"
  // No native sheet (or it failed) — a wa.me tab was opened instead.
  | "whatsapp"
  // Nothing worked: no native share and the wa.me window was blocked/threw.
  | "failed";

export type ShareNightObjectInput = {
  title: string;
  // The WhatsApp-first artifact text from lib/shareArtifacts.ts.
  text: string;
  // Absolute URL — callers resolve relative paths against their origin first.
  url: string;
};

// Injectable seams so the flow is unit-testable without a browser: `nav`
// defaults to the real navigator, `openWindow` to openExternalTab (false only
// when a popup blocker really ate the tab, surfaced as "failed").
export type ShareSheetDeps = {
  nav?: { share?: (data: NativeShareInput) => Promise<void> };
  openWindow?: (href: string) => unknown;
  /** The native-shell sheet. Defaults to the real seam, which no-ops on web. */
  shareNatively?: (input: NativeShareInput) => Promise<NativeShareOutcome>;
};

export async function shareNightObject(
  input: ShareNightObjectInput,
  deps: ShareSheetDeps = {},
): Promise<ShareOutcome> {
  const nav = deps.nav ?? (typeof navigator === "undefined" ? undefined : navigator);
  const openWindow =
    deps.openWindow ??
    ((href: string) => openExternalTab(href));

  const payload: NativeShareInput = input.text.split(/\s+/).includes(input.url)
    ? { title: input.title, text: input.text }
    : input;
  const shareNatively = deps.shareNatively ?? shareViaNativeSheet;
  const native = await shareNatively(payload);
  if (native === "shared") return "shared";
  // A dismissed OS sheet is the person saying no. Opening a WhatsApp tab
  // behind it would be the opposite of what they just asked for.
  if (native === "cancelled") return "cancelled";

  if (typeof nav?.share === "function") {
    try {
      await nav.share(payload);
      return "shared";
    } catch (error) {
      if (isUserCancelledShare(error)) return "cancelled";
      // Real share failure — fall through to the wa.me fallback below.
    }
  }

  try {
    const opened = openWindow(whatsappShareHref(payload.text, payload.url));
    return opened ? "whatsapp" : "failed";
  } catch {
    return "failed";
  }
}

export function xShareHref(text: string, url: string): string {
  return `https://x.com/intent/tweet?${new URLSearchParams({ text, url }).toString()}`;
}

/** Instagram has no web invite intent. An unavailable sheet leaves Copy link visible. */
export function shareLinkViaSheet(input: ShareNightObjectInput, deps: Omit<ShareSheetDeps, "openWindow"> = {}): Promise<ShareOutcome> {
  return shareNightObject(input, { ...deps, openWindow: () => false });
}

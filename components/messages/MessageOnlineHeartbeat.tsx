"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { clearMessageOnline, updateMessageOnline } from "@/lib/messageOnlineClient";
import { isNativeApp } from "@/lib/nativePlatform";

export default function MessageOnlineHeartbeat() {
  const { user, accountRevision } = useAuth();
  const userId = user?.id;
  useEffect(() => {
    clearMessageOnline();
    if (!userId) return;
    const controller = new AbortController();
    const native = isNativeApp();
    let foreground = !native;
    const beat = () => {
      if (controller.signal.aborted) return;
      if (!foreground || document.visibilityState !== "visible") { clearMessageOnline(); return; }
      void updateMessageOnline("beat", undefined, controller.signal).catch(() => { if (!controller.signal.aborted) clearMessageOnline(); });
    };
    if (native) {
      void import("@capacitor/app").then(async ({ App }) => {
        let changed = false;
        const listener = await App.addListener("appStateChange", ({ isActive }) => { changed = true; foreground = isActive; beat(); });
        if (controller.signal.aborted) { await listener.remove(); return; }
        controller.signal.addEventListener("abort", () => { void listener.remove(); }, { once: true });
        const state = await App.getState();
        if (!controller.signal.aborted && !changed) { foreground = state.isActive; beat(); }
      }).catch(() => { if (!controller.signal.aborted) { foreground = false; clearMessageOnline(); } });
    }
    beat();
    const timer = window.setInterval(beat, 45_000);
    document.addEventListener("visibilitychange", beat);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", beat); clearMessageOnline(); };
  }, [userId, accountRevision]);
  return null;
}

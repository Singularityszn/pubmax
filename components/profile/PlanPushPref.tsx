"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { enablePlanPush, planPushEnabled, releasePlanPush } from "@/lib/planPushRegistration";
import { nativePlatform } from "@/lib/nativePlatform";
import { registerNativePlanPush } from "@/lib/nativePush";
import { registerWebPush, webPushSupport } from "@/lib/webPush";
import { compositeActionSignal } from "@/lib/authedFetch";

const subscribe = () => () => {};

export default function PlanPushPref(): React.JSX.Element | null {
  const { user } = useAuth();
  const storedEnabled = useSyncExternalStore(subscribe, () => user ? planPushEnabled(user.id) : false, () => false);
  const [override, setEnabled] = useState<boolean | null>(null);
  const enabled = override ?? storedEnabled;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const registrationAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => registrationAbortRef.current?.abort(), []);
  if (!user) return null;
  async function toggle(): Promise<void> {
    if (!user || busy) return;
    const controller = new AbortController();
    registrationAbortRef.current = controller;
    setBusy(true);
    setNotice("");
    try {
      if (enabled) {
        await releasePlanPush(user.id);
        if (controller.signal.aborted) return;
        setEnabled(false);
      } else {
        let failureMessage = "";
        const save = async (token: string, platform: "web" | "ios" | "android", signal?: AbortSignal) => {
          if (controller.signal.aborted || signal?.aborted) return false;
          const requestSignal = signal ? compositeActionSignal([controller.signal, signal]) : controller.signal;
          try { return await enablePlanPush(token, platform, user.id, requestSignal); }
          catch (error) { failureMessage = error instanceof Error ? error.message : ""; return false; }
        };
        const platform = nativePlatform();
        if (platform) {
          const registered = await registerNativePlanPush(value => save(value, platform));
          if (controller.signal.aborted) return;
          if (!registered) {
            await releasePlanPush(user.id).catch(() => undefined);
            throw new Error(failureMessage || "Could not turn on Plan alerts. Try again.");
          }
          setEnabled(true);
          return;
        }
        if (webPushSupport() !== "supported") throw new Error("Notifications are not available in this browser.");
        const token = await registerWebPush(controller.signal, undefined, (value, signal) => save(value, "web", signal));
        if (controller.signal.aborted) return;
        if (!token) {
          await releasePlanPush(user.id).catch(() => undefined);
          throw new Error(failureMessage || "Could not turn on Plan alerts. Try again.");
        }
        setEnabled(true);
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "Could not update Plan alerts. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div>
    <h3>Plan alerts</h3>
    <p>Get updates about Plans you have joined on this device.</p>
    <div className="accountHubActions">
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void toggle()}>{enabled ? "Turn off Plan alerts" : "Turn on Plan alerts"}</Button>
    </div>
    {notice ? <p role="status">{notice}</p> : null}
  </div>;
}

"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { enablePlanPush, planPushEnabled, releasePlanPush, subscribePlanPushBinding } from "@/lib/planPushRegistration";
import { nativePlatform } from "@/lib/nativePlatform";
import { registerNativePlanPush } from "@/lib/nativePush";
import { registerWebPush, webPushSupport } from "@/lib/webPush";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";

export default function PlanPushPref(): React.JSX.Element | null {
  const { user } = useAuth();
  const deviceEnabled = useSyncExternalStore(subscribePlanPushBinding, () => user ? planPushEnabled(user.id) : false, () => false);
  const [account, setAccount] = useState<{ userId: string; off: boolean; messageEnabled: boolean } | null>(null);
  const currentAccount = account?.userId === user?.id ? account : null;
  const enabled = currentAccount ? !currentAccount.off && (currentAccount.messageEnabled || deviceEnabled) : false;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const registrationAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => registrationAbortRef.current?.abort(), []);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void authedActionFetch("/api/push-tokens", { signal: controller.signal }, { requiresIdentity: true })
      .then(async response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(value => { if (!controller.signal.aborted) setAccount({ ...value, userId: user.id }); })
      .catch(() => { if (!controller.signal.aborted) setNotice("Could not load Plan alerts. Try again."); });
    return () => controller.abort();
  }, [user]);
  if (!user) return null;
  async function toggle(registerDevice = false): Promise<void> {
    if (!user || busy || !currentAccount) return;
    const controller = new AbortController();
    registrationAbortRef.current = controller;
    setBusy(true);
    setNotice("");
    try {
      if (enabled && !registerDevice) {
        await releasePlanPush(user.id, undefined, true);
        setAccount(previous => ({ userId: user.id, off: true, messageEnabled: previous?.messageEnabled ?? false }));
      } else {
        let failureMessage = "";
        const save = async (token: string, platform: "web" | "ios" | "android", signal?: AbortSignal) => {
          if (controller.signal.aborted || signal?.aborted) return false;
          const requestSignal = signal ? compositeActionSignal([controller.signal, signal]) : controller.signal;
          try { return await enablePlanPush(token, platform, user.id, requestSignal, true); }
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
          setAccount(previous => ({ userId: user.id, off: false, messageEnabled: previous?.messageEnabled ?? false }));
          return;
        }
        if (webPushSupport() !== "supported") throw new Error("Notifications are not available in this browser.");
        const token = await registerWebPush(controller.signal, undefined, (value, signal) => save(value, "web", signal));
        if (controller.signal.aborted) return;
        if (!token) {
          await releasePlanPush(user.id).catch(() => undefined);
          throw new Error(failureMessage || "Could not turn on Plan alerts. Try again.");
        }
        setAccount(previous => ({ userId: user.id, off: false, messageEnabled: previous?.messageEnabled ?? false }));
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
      <Button type="button" variant="secondary" disabled={busy || !currentAccount} onClick={() => void toggle()}>{enabled ? "Turn off Plan alerts" : "Turn on Plan alerts"}</Button>
      {enabled && !deviceEnabled ? <Button type="button" variant="secondary" disabled={busy || !currentAccount} onClick={() => void toggle(true)}>Turn on alerts on this device</Button> : null}
    </div>
    {notice ? <p role="status">{notice}</p> : null}
  </div>;
}

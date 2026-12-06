"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { enablePlanPush, planPushEnabled, releasePlanPush, subscribePlanPushBinding } from "@/lib/planPushRegistration";
import { nativePlatform } from "@/lib/nativePlatform";
import { registerNativePlanPush } from "@/lib/nativePush";
import { registerWebPush, webPushSupport } from "@/lib/webPush";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";

export default function PlanPushPref(): React.JSX.Element | null {
  const { user } = useAuth();
  return user ? <PlanPushSettings key={user.id} userId={user.id} /> : null;
}

function PlanPushSettings({ userId }: { userId: string }): React.JSX.Element {
  const deviceEnabled = useSyncExternalStore(subscribePlanPushBinding, () => userId ? planPushEnabled(userId) : false, () => false);
  const [account, setAccount] = useState<{ userId: string; off: boolean } | null>(null);
  const currentAccount = account?.userId === userId ? account : null;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const actionRef = useRef<AbortController | null>(null);
  useEffect(() => () => actionRef.current?.abort(), [userId]);
  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch("/api/push-tokens", { signal: controller.signal }, { requiresIdentity: true })
      .then(async response => { if (!response.ok) { discardBody(response); throw new Error(); } return response.json(); })
      .then(value => { if (!controller.signal.aborted) setAccount({ off: value.off, userId }); })
      .catch(() => { if (!controller.signal.aborted) { setAccount(null); setLoadFailed(true); setNotice("Could not load Plan alerts. Try again."); } });
    return () => controller.abort();
  }, [userId, loadVersion]);
  async function updateAccount(): Promise<void> {
    if (busy || !currentAccount) return;
    const controller = new AbortController();
    actionRef.current = controller;
    setBusy(true);
    setNotice("");
    try {
      const off = !currentAccount.off;
      const response = await authedActionFetch("/api/push-tokens", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ optOut: off }), signal: controller.signal }, { requiresIdentity: true });
      if (!response.ok) { discardBody(response); throw new Error("Could not update Plan alerts. Try again."); }
      if (!controller.signal.aborted) setAccount({ userId, off });
    } catch {
      if (!controller.signal.aborted) setNotice("Could not update Plan alerts. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function updateDevice(): Promise<void> {
    if (busy) return;
    const controller = new AbortController();
    actionRef.current = controller;
    setBusy(true);
    setNotice("");
    try {
      if (deviceEnabled) {
        await releasePlanPush(userId);
      } else {
        let failureMessage = "";
        const save = async (token: string, platform: "web" | "ios" | "android", signal?: AbortSignal) => {
          if (controller.signal.aborted || signal?.aborted) return false;
          const requestSignal = signal ? compositeActionSignal([controller.signal, signal]) : controller.signal;
          try { return await enablePlanPush(token, platform, userId, requestSignal); }
          catch (error) { failureMessage = error instanceof Error ? error.message : ""; return false; }
        };
        const platform = nativePlatform();
        if (!platform && webPushSupport() !== "supported") throw new Error("Notifications are not available in this browser.");
        const registered = platform ? await registerNativePlanPush(value => save(value, platform)) : await registerWebPush(controller.signal, undefined, (value, signal) => save(value, "web", signal));
        if (controller.signal.aborted) return;
        if (!registered) {
          await releasePlanPush(userId).catch(() => undefined);
          throw new Error(failureMessage || "Could not enable alerts on this device. Try again.");
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "Could not update alerts. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const device = nativePlatform() ? "phone" : "browser";
  return <div>
    <h3>Plan alerts</h3>
    <p>Get updates about Plans you have joined.</p>
    <div className="accountHubActions">
      <Button type="button" variant="secondary" disabled={busy || !currentAccount} onClick={() => void updateAccount()}>{currentAccount?.off ? "Turn on Plan alerts" : "Turn off Plan alerts"}</Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void updateDevice()}>{deviceEnabled ? `Remove this ${device} from Plan alerts` : `Add this ${device} to Plan alerts`}</Button>
      {loadFailed ? <Button type="button" variant="secondary" onClick={() => { setLoadFailed(false); setNotice(""); setLoadVersion(value => value + 1); }}>Try again</Button> : null}
    </div>
    <p>Devices with message alerts on also get Plan alerts. Use the Plan alerts switch to stop them everywhere.</p>
    {notice ? <p role="status">{notice}</p> : null}
  </div>;
}

"use client";

import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import ContributionGateDoor from "@/components/identity/ContributionGateDoor";
import { Button } from "@/components/ui/button";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { providerOwnsSession, readProviderAccountSignal } from "@/lib/authProviderRevision";
import { readContributionDoor, type ContributionDoorStatus } from "@/lib/contributionGateStatus";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { isNativeApp } from "@/lib/nativePlatform";
import { isPriceAlertThreshold, PRICE_ALERT_THRESHOLD_PENCE } from "@/lib/priceAlert";
import { registerWebPush, webPushSupport } from "@/lib/webPush";

const AREAS = getNightAreasForCity("london");

export default function PriceAlertPref(): React.JSX.Element | null {
  const { user } = useAuth();
  return user ? <AccountPriceAlert key={user.id} userId={user.id} /> : null;
}

function AccountPriceAlert({ userId }: { userId: string }): React.JSX.Element {
  const [area, setArea] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [readState, setReadState] = useState<"loading" | "ready" | "failed">("loading");
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [gate, setGate] = useState<ContributionDoorStatus | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const scope = new AbortController();
    void authedActionFetch("/api/price-alert", { signal: scope.signal }, { requiresIdentity: true })
      .then(async (response) => {
        const body = await response.json() as Record<string, unknown>;
        if (scope.signal.aborted) return;
        const door = readContributionDoor(body);
        if (door) {
          setGate(door);
          return;
        }
        if (response.ok && body.enabled === false) {
          setEnabled(false);
          setPending(false);
        } else if (response.ok && body.enabled === true && typeof body.area === "string" && isPriceAlertThreshold(body.thresholdPence)) {
          setArea(body.area);
          setEnabled(true);
          setPending(body.status === "pending");
        } else {
          setReadState("failed");
          return;
        }
        setReadState("ready");
      })
      .catch(() => { if (!scope.signal.aborted) setReadState("failed"); });
    return () => { scope.abort(); controller.current?.abort(); };
  }, [readAttempt]);

  function retryRead() {
    setReadState("loading");
    setNotice("");
    setGate(null);
    setReadAttempt((attempt) => attempt + 1);
  }

  async function save(turnOff = false): Promise<void> {
    if (busy) return;
    if (!turnOff && !area) {
      setNotice("Choose an area.");
      return;
    }
    setBusy(true);
    setNotice("");
    const scope = new AbortController();
    controller.current = scope;
    const signal = compositeActionSignal([scope.signal, readProviderAccountSignal()]);
    const ownsSession = () => !signal.aborted && providerOwnsSession("supabase", userId);
    try {
      if (!ownsSession()) return;
      let body: object = { enabled: false };
      if (!turnOff) {
        if (isNativeApp()) {
          setNotice("Price alerts are available on the web. On iPhone, add PUBMAXX to your Home Screen.");
          return;
        }
        if (webPushSupport() !== "supported") {
          setNotice("Price alerts need web notifications. Check your browser and notification settings.");
          return;
        }
        const token = await registerWebPush(signal, undefined, async () => true);
        if (!ownsSession()) return;
        if (!token) {
          setNotice("Could not enable notifications. Check this browser's notification settings.");
          return;
        }
        body = { area, thresholdPence: PRICE_ALERT_THRESHOLD_PENCE, token };
      }
      const response = await authedActionFetch("/api/price-alert", { method: "POST", body: JSON.stringify(body), signal }, { requiresIdentity: true });
      const result = await response.json() as Record<string, unknown>;
      if (!ownsSession()) return;
      if (!response.ok) {
        const door = readContributionDoor(result);
        if (door) setGate(door);
        else setNotice("Could not save your price alert. Try again.");
        return;
      }
      setEnabled(!turnOff);
      setPending(!turnOff && result.status === "pending");
      setNotice(turnOff ? "Price alert off." : result.status === "pending" ? "Alerts start shortly." : "Price alert on for this device.");
    } catch {
      if (ownsSession()) setNotice("Could not save your price alert. Try again.");
    } finally {
      if (!scope.signal.aborted) setBusy(false);
      if (controller.current === scope) controller.current = null;
    }
  }

  const readNotice = readState === "loading" ? "Loading your price alert…"
    : readState === "failed" ? "Could not load your price alert." : "";

  return (
    <div>
      <h3>Price alert</h3>
      <p>Get a notification when a new pint price is under £5 within about 10 minutes walk of {AREAS.find((item) => item.slug === area)?.name ?? "your chosen area"} centre. You can get one alert per area each day. We store the area, not your location.</p>
      {gate ? <ContributionGateDoor status={gate} subject="turn on a price alert" onAsserted={retryRead} /> : readState === "ready" && (
        <div className="accountHubNightProfileGrid">
          <label>Area<select value={area} onChange={(event) => setArea(event.target.value)} disabled={busy}><option value="">Choose an area</option>{AREAS.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select></label>
          <div className="accountHubActions"><Button variant="secondary" type="button" onClick={() => void save()} disabled={busy}>{enabled ? "Update alert" : "Turn alert on"}</Button>{enabled ? <Button variant="ghost" type="button" onClick={() => void save(true)} disabled={busy}>Turn off</Button> : null}</div>
        </div>
      )}
      {!gate && <p role="status">{readNotice || notice || (pending ? "Alerts start shortly." : enabled ? "Price alert on." : "Price alert off.")}</p>}
      {readState === "failed" && <Button variant="secondary" type="button" onClick={retryRead}>Try again</Button>}
    </div>
  );
}

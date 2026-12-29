"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import SignInButton from "@/components/auth/SignInButton";
import { useViewerSession } from "@/components/auth/useViewerSession";
import ContributionGateDoor from "@/components/identity/ContributionGateDoor";
import { Button } from "@/components/ui/button";
import { signInPageHref } from "@/lib/arrivalWelcome";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { providerOwnsSession, readProviderAccountSignal } from "@/lib/authProviderRevision";
import { readContributionDoor, type ContributionDoorStatus } from "@/lib/contributionGateStatus";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { rememberPriceAlertDevice } from "@/lib/nativePriceAlert";
import { isNativeApp } from "@/lib/nativePlatform";
import { isPriceAlertThreshold, PRICE_ALERT_THRESHOLD_PENCE } from "@/lib/priceAlert";
import { priceAlertSignInReturnTo } from "@/lib/priceAlertIntent";
import { registerWebPush, webPushSupport } from "@/lib/webPush";

import "./priceAlertPref.css";

type Suggestion = { name: string; slug: string } | null;

const AREAS = getNightAreasForCity("london");

export default function PriceAlertPref(): React.JSX.Element | null {
  const { user } = useAuth();
  const viewerSession = useViewerSession();
  return viewerSession.signedIn && user ? <AccountPriceAlert key={user.id} userId={user.id} /> : null;
}

/** Entry point from the map or a London pint result. The preference stays account-owned. */
export function PriceAlertOffer({
  venueId,
  venueName,
  returnArea = null,
  suggestion = null,
}: {
  venueId: string | null;
  venueName: string;
  returnArea?: string | null;
  suggestion?: Suggestion;
}): React.JSX.Element {
  const { user, loading } = useAuth();
  const viewerSession = useViewerSession();
  const panelId = useId();
  const safeReturnArea = isLondonArea(returnArea) ? returnArea : "";
  const [open, setOpen] = useState(venueId === null || Boolean(safeReturnArea));
  const [guestArea, setGuestArea] = useState(safeReturnArea);
  const checkingSession = viewerSession.unresolved || (viewerSession.signedIn && (!user || loading));
  const offerContent = !open ? null : checkingSession ? (
    <p role="status">Checking your account…</p>
  ) : viewerSession.signedIn && user ? (
    <AccountPriceAlert key={user.id} userId={user.id} initialArea={safeReturnArea} suggestion={suggestion} />
  ) : viewerSession.signedOut ? (
    <GuestPriceAlert
      area={guestArea}
      venueId={venueId}
      venueName={venueName}
      suggestion={suggestion}
      onAreaChange={setGuestArea}
    />
  ) : null;

  if (venueId === null) return <div className="priceAlertOfferPanel">{offerContent}</div>;
  return (
    <section className="priceAlertOffer" aria-label="Local pint price alerts">
      <Button
        type="button"
        variant="secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? "Close alert options" : "Tell me about pints under £5"}
      </Button>
      <div id={panelId} className="priceAlertOfferPanel" hidden={!open}>
        {offerContent}
      </div>
    </section>
  );
}

function isLondonArea(value: unknown): value is string {
  return typeof value === "string" && AREAS.some((area) => area.slug === value);
}

function PriceAlertAreaSelect({
  value,
  onChange,
  disabled = false,
  suggestion,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  suggestion: Suggestion;
}): React.JSX.Element {
  return (
    <>
    {!value && suggestion && <Button variant="secondary" disabled={disabled} onClick={() => onChange(suggestion.slug)}>
      Use {suggestion.name} near the map centre
    </Button>}
    <label className="priceAlertAreaField">
      Area
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        <option value="">Choose a London area</option>
        {AREAS.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
      </select>
    </label>
    </>
  );
}

function alertExplanation(areaSlug: string): string {
  const area = areaSlug ? AREAS.find((item) => item.slug === areaSlug) : null;
  const place = area ? `in ${area.name}` : "in your chosen area";
  return `Get new pint prices below £5 ${place}, within an estimated 10-minute walk of the area centre. We never use your live location. The limit is one alert per selected area each London calendar day.`;
}

function GuestPriceAlert({
  area,
  venueId,
  venueName,
  suggestion,
  onAreaChange,
}: {
  area: string;
  venueId: string | null;
  venueName: string;
  suggestion: Suggestion;
  onAreaChange: (value: string) => void;
}): React.JSX.Element {
  const next = area ? priceAlertSignInReturnTo(venueId, area) : null;
  return (
    <div className="priceAlertPreference">
      <h3>Price alerts for local pints</h3>
      <PriceAlertAreaSelect suggestion={suggestion} value={area} onChange={onAreaChange} />
      {area ? <p>{alertExplanation(area)}</p> : <p>Choose an area for pints under £5. We use the area centre, not your live location.</p>}
      {next ? (
        <>
          <p>Sign in or create an account to return to {venueName} with {AREAS.find((item) => item.slug === area)?.name} selected. The alert stays off until you choose Turn alert on.</p>
          <div className="priceAlertActions">
            {venueId === null ? <Button asChild><a href={signInPageHref(next)}>Sign in</a></Button> : <SignInButton next={next} />}
          </div>
        </>
      ) : null}
    </div>
  );
}

function AccountPriceAlert({
  userId,
  initialArea = "",
  suggestion = null,
}: {
  userId: string;
  initialArea?: string;
  suggestion?: Suggestion;
}): React.JSX.Element {
  const [area, setArea] = useState(() => isLondonArea(initialArea) ? initialArea : "");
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
        } else if (response.ok && body.enabled === true && isLondonArea(body.area) && isPriceAlertThreshold(body.thresholdPence)) {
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
      let body: { token?: string; enabled?: false; area?: string; thresholdPence?: number } = { enabled: false };
      if (!turnOff) {
        const native = isNativeApp();
        const pushSupport = native ? "supported" : webPushSupport();
        if (pushSupport === "unsupported") {
          setNotice("Price alerts need a browser that supports notifications. You can still save pubs to Want to Visit.");
          return;
        }
        if (pushSupport === "blocked") {
          setNotice("Notifications are blocked in this browser. Change its settings to enable alerts. You can still save pubs to Want to Visit.");
          return;
        }
        const token = native
          ? await (await import("@/lib/nativePush")).registerNativePriceAlert(signal)
          : await registerWebPush(signal, undefined, async () => true);
        if (!ownsSession()) return;
        if (!token) {
          setNotice(native
            ? "Could not turn on alerts. Check notification permissions in your phone settings and try again."
            : "Notification setup did not finish. Check this browser's settings. You can still save pubs to Want to Visit.");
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
        else if (!turnOff && response.status === 503 && isNativeApp()) setNotice("Price alerts are unavailable on this phone. Try again later.");
        else setNotice("Could not save your price alert. Try again.");
        return;
      }
      if (isNativeApp()) rememberPriceAlertDevice(userId, body.token ?? null);
      setEnabled(!turnOff);
      setPending(!turnOff && result.status === "pending");
      setNotice(turnOff ? "Price alert off." : result.status === "pending" ? "Alert setup is pending." : "Price alert is on for this device.");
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
    <div className="priceAlertPreference">
      <h3>Price alert</h3>
      <p>{alertExplanation(area)}</p>
      {enabled && !gate && <p>Only one device gets alerts. Updating sends them here.</p>}
      {gate ? <ContributionGateDoor status={gate} subject="turn on a price alert" /> : readState === "ready" && (
        <div className="priceAlertPreferencesGrid">
          <PriceAlertAreaSelect suggestion={suggestion} value={area} onChange={setArea} disabled={busy} />
          <div className="priceAlertActions">
            <Button variant="secondary" type="button" onClick={() => void save()} disabled={busy}>{enabled ? "Update alert" : "Turn alert on"}</Button>
            {enabled ? <Button variant="ghost" type="button" onClick={() => void save(true)} disabled={busy}>Turn off</Button> : null}
          </div>
        </div>
      )}
      {!gate && <p role="status">{readNotice || notice || (pending ? "Alert setup is pending." : enabled ? "Price alert is on." : "Price alert off.")}</p>}
      {readState === "failed" && <Button variant="secondary" type="button" onClick={retryRead}>Try again</Button>}
    </div>
  );
}

"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isPlanPresentation, planRevealScope, type PlanPresentation } from "@/lib/planPresentation";
import { discardBody } from "@/lib/responseBody";
import { Button } from "@/components/ui/button";
import { ICON_SIZE } from "@/lib/iconScale";
import { Mail } from "lucide-react";
import "./planNightPresentation.css";
import { fetchPlanSeat } from "@/lib/planSessionCapability";

type PresentationContext = {
  value: PlanPresentation | null;
  /** A settings read for this scope is still owed. Never true without a member token. */
  loading: boolean;
  uncertain: boolean;
  pending: boolean;
  message: string | null;
  revealed: readonly string[];
  nextHidden?: string;
  reveal: (venueId: string) => void;
  showAll: () => void;
  change: (enabled: boolean) => Promise<void>;
  retry: () => void;
};
const Context = createContext<PresentationContext | null>(null);
const REVEAL_EVENT = "pubmax:plan-mystery-reveal";
const volatileReveals = new Map<string, string>();
const revealOwners = new Map<string, number>();

function storedReveals(key: string | null): string {
  if (!key) return "[]";
  try { return sessionStorage.getItem(key) ?? volatileReveals.get(key) ?? "[]"; } catch { return volatileReveals.get(key) ?? "[]"; }
}

function forgetReveals(key: string | null) {
  if (!key) return;
  volatileReveals.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
  window.dispatchEvent(new Event(REVEAL_EVENT));
}

function parseReveals(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 12) : [];
  } catch { return []; }
}

async function requestPresentation(url: string, options: RequestInit, controller: AbortController): Promise<unknown> {
  let rejectCancelled: () => void = () => undefined;
  const cancelled = new Promise<never>((_, reject) => { rejectCancelled = () => reject(new Error("request-ended")); });
  controller.signal.addEventListener("abort", rejectCancelled, { once: true });
  const timeout = setTimeout(() => controller.abort(), 8_000);
  const read = async () => {
    const response = await fetchPlanSeat(url, { ...options, signal: controller.signal });
    if (controller.signal.aborted || !response.ok) { discardBody(response); throw new Error("unavailable"); }
    return response.json();
  };
  try { return await Promise.race([read(), cancelled]); }
  finally {
    clearTimeout(timeout);
    controller.signal.removeEventListener("abort", rejectCancelled);
  }
}

export function usePlanNightPresentation() { return useContext(Context); }

type Stop = { venueId: string; position: number };

function sealed(setting: Pick<PresentationContext, "loading" | "uncertain" | "value" | "revealed"> | null, stop: Stop, visited: readonly number[]) {
  return Boolean(setting?.loading || setting?.uncertain || setting?.value?.mysteryEnabled) && stop.position > 0 && !visited.includes(stop.position)
    && !setting?.revealed.includes("*") && !setting?.revealed.includes(stop.venueId);
}

export default function PlanNightPresentation({ planId, memberToken, ownerKey, revision, saved = null, stops, visited = [], children }: {
  planId: string; memberToken: string; ownerKey: string; revision: number; children: ReactNode;
  stops?: readonly Stop[]; visited?: readonly number[];
  /** The setting of a plan opened from this device's copy, which nothing live answers. */
  saved?: PlanPresentation | null;
}) {
  const scope = `${planId}:${ownerKey}:${memberToken}:${revision}`;
  const currentScope = useRef(scope);
  const [read, setRead] = useState<{ scope: string; value: PlanPresentation | null; message: string | null; local?: string[] } | null>(null);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const active = useRef(true);
  const writing = useRef(false);
  const requestVersion = useRef(0);
  const value = saved ?? (read?.scope === scope ? read.value : null);
  const storageKey = value ? planRevealScope(planId, value.memberId, ownerKey, value.routeRevision) : null;
  const event = `pubmax:plan-presentation:${planId}`;

  useEffect(() => {
    active.current = true;
    currentScope.current = scope;
    return () => {
      active.current = false;
      requestVersion.current += 1;
    };
  }, [scope]);

  useEffect(() => {
    if (!storageKey) return;
    revealOwners.set(storageKey, (revealOwners.get(storageKey) ?? 0) + 1);
    return () => {
      const remaining = (revealOwners.get(storageKey) ?? 1) - 1;
      if (remaining > 0) revealOwners.set(storageKey, remaining);
      else { revealOwners.delete(storageKey); forgetReveals(storageKey); }
    };
  }, [storageKey]);

  useEffect(() => {
    if (!memberToken || saved) return;
    let mounted = true;
    const version = ++requestVersion.current;
    const controller = new AbortController();
    void requestPresentation(`/api/plans/${planId}/presentation`, {
      cache: "no-store", headers: { authorization: `Bearer ${memberToken}` },
    }, controller).then((body) => {
      if (!isPlanPresentation(body) || body.routeRevision !== revision) throw new Error("changed");
      if (mounted && !controller.signal.aborted && version === requestVersion.current) setRead({ scope, value: body, message: null });
    }).catch(() => {
      if (mounted && active.current && currentScope.current === scope && version === requestVersion.current) {
        setRead(previous => ({ ...(previous?.scope === scope ? previous : { scope, value: null }), message: "Couldn’t check which stops to hide." }));
      }
    });
    return () => { mounted = false; controller.abort(); };
  }, [planId, memberToken, scope, revision, saved, tick]);

  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    window.addEventListener(event, refresh);
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 30_000);
    return () => { window.clearInterval(timer); window.removeEventListener(event, refresh); window.removeEventListener("focus", refresh); };
  }, [event]);

  const subscribe = useCallback((notify: () => void) => {
    window.addEventListener(REVEAL_EVENT, notify);
    window.addEventListener("storage", notify);
    return () => { window.removeEventListener(REVEAL_EVENT, notify); window.removeEventListener("storage", notify); };
  }, []);
  const raw = useSyncExternalStore(subscribe, () => storedReveals(storageKey), () => "[]");
  const uncertain = Boolean(memberToken && !value && read?.scope === scope);
  const revealed = uncertain ? read?.local ?? [] : parseReveals(raw);

  function reveal(venueId: string) {
    const ids = [...new Set([...revealed, venueId])];
    if (!storageKey) {
      if (uncertain) setRead(current => current?.scope === scope ? { ...current, local: ids } : current);
      return;
    }
    volatileReveals.set(storageKey, JSON.stringify(ids));
    try { sessionStorage.setItem(storageKey, JSON.stringify(ids)); } catch { /* Keep the reveal usable in memory. */ }
    window.dispatchEvent(new Event(REVEAL_EVENT));
  }

  async function change(enabled: boolean) {
    if (!value?.canEdit || writing.current) return;
    writing.current = true;
    const version = ++requestVersion.current;
    setPendingScope(scope);
    const controller = new AbortController();
    try {
      const body = await requestPresentation(`/api/plans/${planId}/presentation`, {
        method: "PUT", cache: "no-store",
        headers: { authorization: `Bearer ${memberToken}`, "content-type": "application/json" },
        body: JSON.stringify({ mysteryEnabled: enabled, expectedRouteRevision: revision }),
      }, controller);
      if (!isPlanPresentation(body)) throw new Error("invalid");
      if (!active.current || currentScope.current !== scope) return;
      if (version === requestVersion.current) setRead({ scope, value: body, message: enabled ? "Stops are hidden. Anyone can still open the full route." : "Stops are showing." });
      window.dispatchEvent(new Event(event));
    } catch {
      if (active.current && currentScope.current === scope && version === requestVersion.current) setRead({ scope, value, message: "Couldn’t save that change. Try again." });
    } finally {
      writing.current = false;
      if (active.current && currentScope.current === scope) setPendingScope(null);
    }
  }

  const loading = !saved && Boolean(memberToken) && read?.scope !== scope;
  const nextHidden = stops?.find(stop => sealed({ loading, uncertain, value, revealed }, stop, visited))?.venueId;
  return <Context.Provider value={{ value, loading, uncertain, nextHidden, pending: pendingScope === scope, message: read?.scope === scope ? read.message : null,
    revealed, reveal, showAll: () => reveal("*"), change, retry: () => setTick((n) => n + 1) }}>{children}</Context.Provider>;
}

/** `host` holds the host's switch in place while the setting loads, so the
    section keeps its height and the share column beside it does not jump. */
export function PlanMysteryControls({ host = false, readOnly = false, unavailable = false }: { host?: boolean; readOnly?: boolean; unavailable?: boolean }) {
  const context = usePlanNightPresentation();
  if (!context) return null;
  const { value, loading, pending, message } = context;
  const enabled = value?.mysteryEnabled;
  const failed = host && unavailable && !loading && !enabled;
  if (readOnly && !enabled && !failed && !message) return null;
  return <section className="planMystery" aria-label="Hidden stops" aria-busy={loading}>
    <div className="planMystery__heading"><h3>Hidden stops</h3>
      {!readOnly && (value?.canEdit || (host && loading)) ? <Button type="button" variant="secondary" aria-pressed={enabled} disabled={pending || !value}
        onClick={() => { if (value) void context.change(!value.mysteryEnabled); }}>{pending ? "Saving…" : enabled ? "Show stops" : "Hide stops"}</Button> : null}
    </div>
    {failed ? <p role="alert">Plan saved. We couldn’t hide the stops. Check the route before sharing.</p>
      : enabled ? <p>{context.revealed.includes("*") ? "You can see the whole route on this device." : "Open the next stop when you arrive."}</p>
      : !readOnly && !context.uncertain && <p>The host can hide the next stops as a surprise.</p>}
    {(enabled || context.uncertain) && !context.revealed.includes("*") ? <Button type="button" variant="secondary" onClick={context.showAll}>Show full route</Button> : null}
    {message ? <p role="status">{message} {context.uncertain ? <Button type="button" variant="secondary" onClick={context.retry}>Try again</Button> : null}</p> : null}
  </section>;
}

/** A stop's name, open to its pub page. That page is the one the phone saves for a night without signal. */
export function PlanStopLink({ venueId, name }: { venueId: string; name: string }) {
  return <Link className="planStopLink" prefetch={false} href={`/pubs/${encodeURIComponent(venueId)}`}>{name}</Link>;
}

export function MysteryStopTitle({ venueId, name, position, alreadyVisited = false }: {
  venueId: string; name: string; position: number; alreadyVisited?: boolean;
}) {
  const context = usePlanNightPresentation();
  const focusLink = useRef(false);
  const link = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusLink.current) link.current?.querySelector("a")?.focus();
    focusLink.current = false;
  });
  if (!context || alreadyVisited || !sealed(context, { venueId, position }, [])) {
    return <strong ref={link} className="planMystery__revealed"><PlanStopLink venueId={venueId} name={name} /></strong>;
  }
  if (context.loading || (context.nextHidden && context.nextHidden !== venueId)) return <strong>Stop {position + 1} is hidden</strong>;
  return <Button type="button" variant="secondary" className="planMystery__envelope" onClick={() => { focusLink.current = true; context.reveal(venueId); }}>
    <Mail size={ICON_SIZE.inline} aria-hidden="true" /> Open stop {position + 1}
  </Button>;
}

export function MysteryGlanceLine({ venueId, position, alreadyVisited = false, children }: { venueId?: string; position: number; alreadyVisited?: boolean; children: ReactNode }) {
  const isSealed = useSealedStops();
  if (venueId && !alreadyVisited && isSealed({ venueId, position })) return <>Stop {position + 1} is hidden.</>;
  return <>{children}</>;
}

/** Tells whether a stop is still in its envelope, by the same rule as MysteryStopTitle. */
export function useSealedStops(visitedPositions: readonly number[] = []) {
  const context = usePlanNightPresentation();
  return (stop: Stop): boolean => sealed(context, stop, visitedPositions);
}

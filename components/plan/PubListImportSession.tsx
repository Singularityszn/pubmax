"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type RefObject, type ComponentProps } from "react";

import { caughtErrorMessage } from "@/lib/apiErrorMessage";
import type { ViewerSession } from "@/components/auth/useViewerSession";
import { probeWebGl2 } from "@/components/map/canvas/webgl";
import { Button } from "@/components/ui/button";
import PlanTuneSheet from "@/components/plan/PlanTuneSheet";
import { trackEvent } from "@/lib/analytics";
import { authedActionJson } from "@/lib/authedFetch";
import { transferGeneratedRouteToDraft, type MapGeneratedRouteResponse } from "@/lib/mapRouteTransfer";
import { planCrawlRouteStops } from "@/lib/planCrawlRouteMap";
import type { ImportCandidate, PubListNightDraft } from "@/lib/pubListImport";
import type { LngLat } from "@/lib/routeMiniMap";
import { safeLocalStorage } from "@/lib/safeStorage";
import { safeSessionStorage } from "@/lib/safeStorage";
import { forgetPubImportReview, keepPubImportReview, readPubImportReview, type PubImportReview as Review, type PubImportReviewItem as ReviewItem, type PubImportViewer } from "@/lib/pubImportReview";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";


const ListMapCanvas = dynamic(() => import("@/components/map/canvas/PlanCrawlRouteMapCanvas"), { ssr: false });

const NO_LINE: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function ListMap(props: ComponentProps<typeof ListMapCanvas>) {
  const [canDraw, setCanDraw] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    const supported = probeWebGl2().hasContext;
    void Promise.resolve().then(() => { if (active) setCanDraw(supported); });
    return () => { active = false; };
  }, []);
  if (canDraw === null) return <p>Loading the map…</p>;
  return canDraw ? <ListMapCanvas {...props} /> : <p>Couldn&apos;t load the map. Your pubs are listed above.</p>;
}

type Cluster = { venueIds: string[]; remainingIds: string[]; distanceBasis: string; nightArea: string | null };
type Generated = MapGeneratedRouteResponse & { grounded?: boolean; error?: string; message?: string };

export function ImportSession({ phase, viewer, onClose, returnFocusRef }: { phase: ViewerSession["phase"]; viewer: PubImportViewer; onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  const [text, setText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [review, setReview] = useState<Review | null>(() => readPubImportReview(safeSessionStorage(), viewer));
  const requireAccount = usePlanActionAccount();
  const [drafts, setDrafts] = useState<PubListNightDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [edit, setEdit] = useState<{ index: number; text: string } | null>(null);
  const [route, setRoute] = useState<Generated | null>(null);
  const [mapShown, setMapShown] = useState(true);
  const abort = useRef<AbortController | null>(null);
  const gate = useRef(false);
  const reviewIntroRef = useRef<HTMLParagraphElement>(null);
  const routeHeadingRef = useRef<HTMLHeadingElement>(null);
  const signedIn = phase === "signed-in";

  useEffect(() => { reviewIntroRef.current?.focus(); }, [review?.importId]);
  useEffect(() => { if (route) routeHeadingRef.current?.focus(); }, [route]);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    void authedActionJson<{ drafts?: PubListNightDraft[]; error?: string }>("/api/pub-list-import", {
      method: "GET", signal: controller.signal,
    }, { requiresIdentity: true }).then(({ response, body }) => {
      if (response.ok) setDrafts(body.drafts ?? []);
      else setMessage(body.error ?? "Couldn't load your drafts. Try again.");
    }).catch(() => { if (!controller.signal.aborted) setMessage("Couldn't load your drafts. Try again."); });
    return () => { controller.abort(); abort.current?.abort(); };
  }, [signedIn]);

  async function request<T>(body: unknown, url = "/api/pub-list-import", requiresIdentity = false): Promise<T> {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const result = await authedActionJson<T & { error?: string }>(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: controller.signal,
    }, { requiresIdentity });
    if (!result.response.ok) throw new Error(result.body.error ?? "Couldn't do that. Try again.");
    return result.body;
  }

  async function act(work: () => Promise<void>) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setMessage("");
    try { await work(); }
    catch (error) {
      if (!abort.current?.signal.aborted) setMessage(caughtErrorMessage(error, "Couldn't do that. Try again."));
    } finally { gate.current = false; setBusy(false); }
  }

  const unresolved = review?.items.some((item) => item.state === "ambiguous") ?? false;
  const selected = useMemo(() => review?.items.flatMap((item) => item.state === "matched" || item.state === "closed" ? [item.venue] : []) ?? [], [review]);
  const unique = useMemo(() => [...new Map(selected.map((venue) => [venue.id, venue])).values()], [selected]);
  const routable = unique.filter((venue) => !venue.closed && venue.layer === "curated");
  const located = useMemo(() => unique.filter((venue): venue is ImportCandidate & { lat: number; lng: number } =>
    Number.isFinite(venue.lat) && Number.isFinite(venue.lng)), [unique]);
  const coords = useMemo<LngLat[]>(() => located.map((venue) => [venue.lng, venue.lat]), [located]);
  const routeStops = useMemo(() => planCrawlRouteStops({ coords, names: located.map((venue) => venue.name), venueIds: located.map((venue) => venue.id), areaDescription: "" }, []), [coords, located]);
  const routeIds = Array.isArray(route?.stops) ? route.stops.map((stop) => stop.venueId) : [];
  const remaining = unique.filter((venue) => !routeIds.includes(venue.id));

  function updateItems(items: ReviewItem[]) {
    if (!review) return;
    setReview({ ...review, items });
    setRoute(null);
  }

  async function match() {
    await act(async () => {
      trackEvent("pub_list_import_started", { input_kind: "pasted_text" });
      const result = await request<Review>({ text, ...(sourceUrl.trim() ? { sourceUrl: sourceUrl.trim() } : {}) });
      setReview(result);
      setText("");
      setSourceUrl("");
      setRoute(null);
      trackEvent("pub_list_import_matched", {
        count_matched: result.items.filter((item) => item.state === "matched").length,
        count_ambiguous: result.items.filter((item) => item.state === "ambiguous").length,
        count_unmatched: result.items.filter((item) => item.state === "unmatched").length,
      });
    });
  }

  async function plan() {
    await act(async () => {
      setRoute(null);
      const cluster = await request<Cluster>({ action: "cluster", venueIds: routable.map((venue) => venue.id) });
      if (cluster.venueIds.length < 3 || !cluster.nightArea) {
        setMessage("These pubs are too far apart for a crawl. You can still save them.");
        return;
      }
      const result = await request<Generated>({
        cityId: "london", query: "A crawl from my pub list",
        context: { nightArea: cluster.nightArea, stopCount: cluster.venueIds.length },
        anchor: { venueId: cluster.venueIds[0], source: "map-search", acceptedArea: null, startsAt: null, venueIds: cluster.venueIds },
      }, "/api/plans/generate");
      const stops = result.stops ?? [];
      if (result.outcome !== "route" || result.grounded !== true || result.anchored !== true
        || result.anchorVenueId !== cluster.venueIds[0] || stops[0]?.venueId !== cluster.venueIds[0]
        || result.anchorSource !== "map-search" || typeof result.groundingProof !== "string"
        || stops.length !== cluster.venueIds.length || new Set(stops.map((stop) => stop.venueId)).size !== stops.length
        || stops.some((stop) => !cluster.venueIds.includes(String(stop.venueId)))) {
        throw new Error(result.message ?? "Couldn't make a plan from these pubs. Your list is still here.");
      }
      setRoute(result);
      trackEvent("pub_list_import_routed", { stops: stops.length });
    });
  }

  return <PlanTuneSheet open title="Import a pub list" onClose={onClose} returnFocusRef={returnFocusRef}>
    <div className="pubImport">
      {phase === "unresolved" ? <p>Loading…</p> : <>
        {!review ? <>
          <label htmlFor="pub-import-text">Paste your pub list</label>
          <textarea id="pub-import-text" rows={6} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} disabled={busy} aria-describedby="pub-import-privacy" />
          <p id="pub-import-privacy">Up to 4,000 characters. We delete the text after matching. Another company may see some of it to match pub names.</p>
          <label htmlFor="pub-import-source">Link to the post (optional)</label>
          <input id="pub-import-source" type="url" inputMode="url" value={sourceUrl} maxLength={2048} onChange={(event) => setSourceUrl(event.target.value)} disabled={busy} aria-describedby="pub-import-link-help" />
          <p id="pub-import-link-help">Saved as credit. We never open it.</p>
          <Button type="button" onClick={() => void match()} disabled={busy || !text.trim()}>Find pubs</Button>
          {drafts.length ? <section aria-label="Saved drafts"><h3>Saved drafts</h3><ul>{drafts.map((draft) => <li key={draft.id}>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void act(async () => {
              const result = await request<Review>({ action: "resume", importId: draft.id }, "/api/pub-list-import", true);
              setReview(result); setRoute(null); setEdit(null); setMapShown(true);
            })}>{draft.venueIds.length} pubs{draft.source?.handle ? ` from ${draft.source.handle}` : ""} · {new Date(draft.createdAt).toLocaleDateString("en-GB")}</Button>
          </li>)}</ul></section> : null}
        </> : <>
          <p ref={reviewIntroRef} tabIndex={-1}>{review.items.length} {review.items.length === 1 ? "line" : "lines"} found. Check each pub.</p>
          {review.source ? <p>List credit: <a href={review.source.url} target="_blank" rel="noreferrer noopener">{review.source.handle ?? "Original post"}</a></p> : null}
          {review.truncated ? <p>We used the first 40 lines. Import the rest separately.</p> : null}
          {review.missingCount ? <p>{review.missingCount} saved pubs are no longer listed.</p> : null}
          <ol className="pubImport__lines">{review.items.map((item, index) => <li key={index}>
            <h3>{index + 1}. {item.name}</h3>
            <p className="pubImport__state">{item.state === "matched" ? "Matched" : item.state === "ambiguous" ? "Choose the pub" : item.state === "closed" ? "Closed" : "Not found"}</p>
            {"venue" in item ? <p>{item.venue.layer === "curated" ? <a href={`/map?sel=${encodeURIComponent(item.venue.id)}`}>{item.venue.name}</a> : item.venue.name} · {item.venue.area}{(item.venue.layer === "national" || item.venue.hasPrice === false) ? " · No price yet" : ""}</p> : null}
            <blockquote><p>{item.rawLine}</p><cite>{review.restored ? "From your draft" : item.edited ? "Your edited line" : review.source?.handle ? `From ${review.source.handle}` : "From your text"}</cite></blockquote>
            {item.state === "ambiguous" ? <>
              <label htmlFor={`pub-import-choice-${index}`}>Which {item.name}?</label>
              <select id={`pub-import-choice-${index}`} value="" disabled={busy || edit !== null} onChange={(event) => {
                const venue = item.candidates.find((candidate) => candidate.id === event.target.value);
                if (venue) updateItems(review.items.map((row, i) => i === index ? { rawLine: item.rawLine, name: item.name, areaHint: item.areaHint, ...(item.edited ? { edited: true as const } : {}), state: venue.closed ? "closed" : "matched", venue } : row));
              }}><option value="">Choose a pub</option>{item.candidates.map((venue) => <option key={venue.id} value={venue.id}>{venue.name} · {venue.area}{venue.postcodeDistrict ? ` ${venue.postcodeDistrict}` : ""}{venue.closed ? " · Closed" : ""}</option>)}</select>
              {item.candidateCount > item.candidates.length ? <p>More pubs have this name. Add an area.</p> : null}
            </> : null}
            {item.state === "unmatched" ? <a href={`/add-a-pub?name=${encodeURIComponent(item.name)}`}>Add this pub</a> : null}
            {edit?.index === index ? <div>
              <label htmlFor="pub-import-edit">Edit line {index + 1}</label>
              <input id="pub-import-edit" value={edit.text} maxLength={4000} disabled={busy} onChange={(event) => setEdit({ index, text: event.target.value })} />
              <div className="pubImport__rowActions">
                <Button type="button" variant="secondary" disabled={busy || !edit.text.trim()} onClick={() => void act(async () => {
                  const result = await request<Review>({ text: edit.text });
                  const replacement = result.items[0];
                  if (result.items.length !== 1 || !replacement) throw new Error("Use one pub per line.");
                  updateItems(review.items.map((row, i) => i === index ? { ...replacement, edited: true } : row)); setEdit(null);
                })}>Find pub</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setEdit(null)}>Cancel</Button>
              </div>
            </div> : <div className="pubImport__rowActions">
              <Button type="button" variant="ghost" disabled={busy || edit !== null} aria-label={`Edit line ${index + 1}`} onClick={() => { setEdit({ index, text: item.rawLine }); setRoute(null); }}>Edit</Button>
              <Button type="button" variant="ghost" disabled={busy || edit !== null} aria-label={`Remove line ${index + 1}`} onClick={() => updateItems(review.items.filter((_, i) => i !== index))}>Remove</Button>
            </div>}
          </li>)}</ol>
          {mapShown && located.length ? <section aria-label="Imported pubs on the map">
            <h3>Your pubs</h3><p>Numbers follow your list, not a route.</p>
            <div className="pubImport__map"><ListMap stopCoords={coords} routeLine={NO_LINE} routeStops={routeStops} lineCoords={[]} /></div>
            <Button type="button" variant="ghost" onClick={() => setMapShown(false)}>Hide map</Button>
          </section> : null}
          {unresolved ? <p>Choose a pub for each line, or remove the line.</p> : null}
          <p>Only open London pubs can go in a crawl.</p>
          {routable.length < 3 ? <p>You need three London pubs to make a plan.</p> : null}
          <div className="pubImport__actions">
            <Button type="button" variant={route ? "secondary" : "primary"} disabled={busy || edit !== null || unresolved || routable.length < 3} onClick={() => void plan()}>Make a plan</Button>
            <Button type="button" variant="secondary" disabled={busy || edit !== null || unresolved || unique.length === 0} onClick={() => void act(async () => {
              if (!signedIn) {
                keepPubImportReview(safeSessionStorage(), review);
                if (!requireAccount()) return;
              }
              const { draft } = await request<{ draft: PubListNightDraft }>({ action: "save", importId: review.importId, venueIds: unique.map((venue) => venue.id), ...(review.source ? { sourceUrl: review.source.url } : {}) }, "/api/pub-list-import", true);
              forgetPubImportReview(safeSessionStorage(), viewer);
              setDrafts((current) => [draft, ...current.filter((held) => held.id !== draft.id)]);
              setMessage(`Saved ${draft.venueIds.length} pubs. Lines we couldn't find aren't saved.`);
            })}>Save</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setReview(null); setEdit(null); setRoute(null); }}>New list</Button>
          </div>
          {route ? <section aria-label="Your imported plan">
            <h3 ref={routeHeadingRef} tabIndex={-1}>{routeIds.length} of {unique.length} pubs in this crawl</h3>
            <ol>{route.stops?.map((stop) => <li key={String(stop.venueId)}>{String(stop.venueName)}</li>)}</ol>
            {remaining.length ? <><h3>Not in this crawl</h3><ul>{remaining.map((venue) => <li key={venue.id}>{venue.name} · {venue.area}{venue.closed ? " · Closed" : ""}</li>)}</ul></> : null}
            <p>Check prices and hours in the plan before you go.</p>
            <Button type="button" onClick={() => {
              if (!transferGeneratedRouteToDraft(route, safeLocalStorage())) { setMessage("Couldn't save this crawl. Try again."); return; }
              // The composer reads the route draft once on mount, so this needs a document navigation.
              window.location.assign(new URL("/plan", window.location.origin).href);
            }}>Open plan</Button>
          </section> : null}
        </>}
      </>}
      <p role="status" aria-live="polite">{busy ? "Loading…" : message}</p>
    </div>
  </PlanTuneSheet>;
}

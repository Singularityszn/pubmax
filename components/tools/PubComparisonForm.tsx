"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useComparisonMap } from "@/components/plan/planComparisonMap";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { readComparisonDraft, saveComparisonDraft } from "@/lib/pubComparisonDraft";
import { takePalComparison, clearComparisonSeed, readComparisonSeed } from "@/lib/pubComparisonSeed";
import { trackEvent } from "@/lib/analytics";
import { categoryLabel } from "@/lib/drinks";
import { currencyForVenueId, currencySymbol } from "@/lib/formatGbp";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import {
  acceptsSecondChoice, comparisonDrinkKey, PUB_COMPARISON_MAX_LINES, PUB_COMPARISON_MAX_QUANTITY, PUB_COMPARISON_MAX_VENUES,
  type NearbyPubComparisonResult, type PubComparisonCatalogue, type PubComparisonOrderLine, type PubComparisonRequest, type PubComparisonResponse, type PubComparisonSeed, type PubComparisonSeedResult,
} from "@/lib/pubComparison";
import { fetchPubComparison, usePubComparisonCatalogue } from "@/lib/usePubComparisonCatalogue";
import PubComparisonResults from "./PubComparisonResults";
import { ComparisonVoteLink } from "./ComparisonVoteLink";
import PubComparisonShare, { ComparisonPollSession, useComparisonSending } from "./PubComparisonShare";
import { comparisonMoney } from "@/lib/pubComparisonPresentation";

type SearchHit = { id: string; name: string; area: string };
type SearchState = { query: string; hits: SearchHit[]; message: string };

function budgetInPence(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const amount = Number(trimmed);
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed) || amount <= 0 || amount > 10000) return null;
  return Math.round(amount * 100);
}
function draftWithBudget(request: PubComparisonRequest, budget: string) {
  const amount = budgetInPence(budget);
  return { ...request, ...(typeof amount === "number" ? { budgetPence: amount } : {}) };
}

function DrinkSelect({ id, value, label, onChange, children }: {
  id?: string; value: string; label: string; onChange: (value: string) => void; children: ReactNode;
}) {
  return <span className="pubComparisonDrinkSelect">
    <span aria-hidden="true">{label}</span>
    <ChevronDown size={16} aria-hidden="true" />
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </span>;
}

function SecondChoice({ line, drinks, onChange }: {
  line: PubComparisonOrderLine;
  drinks: PubComparisonCatalogue["drinks"];
  onChange: (value: string) => void;
}) {
  if (!acceptsSecondChoice(line.category)) return null;
  const choices = drinks.filter((drink) => drink.key !== comparisonDrinkKey(line)
    && drink.key === comparisonDrinkKey({ ...line, drinkLabel: drink.drinkLabel }));
  if (!choices.length && !line.alternativeLabel) return null;
  const firstChoice = "Keep my first choice only";
  const alternative = choices.find((drink) => drink.drinkLabel === line.alternativeLabel);
  const selected = line.alternativeLabel ? `${line.alternativeLabel}, ${alternative?.serving ?? line.serving}` : firstChoice;
  return <label>
    If there’s no price for {line.drinkLabel}, {line.serving}
    <DrinkSelect value={line.alternativeLabel ?? ""} label={selected} onChange={onChange}>
      <option value="">{firstChoice}</option>
      {line.alternativeLabel && !alternative ? <option value={line.alternativeLabel}>{selected}</option> : null}
      {choices.map((drink) => <option key={drink.key} value={drink.drinkLabel}>{drink.drinkLabel}, {drink.serving}</option>)}
    </DrinkSelect>
  </label>;
}

function NearbyResults({ result, budget, busy, compare }: {
  result: NearbyPubComparisonResult | null; budget: string; busy: boolean; compare: (id: string) => void;
}) {
  if (!result) return null;
  return <section aria-label="Nearby complete orders">
    <p>Within 2 km of {result.origin.name}, measured in a straight line. Ranked by complete order price.</p>
    {result.origin.items.filter((item) => item.substituted).map(({ requested, evidence }) => (
      <p key={comparisonDrinkKey(requested)}>At {result.origin.name}, the total uses {evidence?.drinkLabel}, {evidence?.serving} instead of {requested.drinkLabel}.</p>
    ))}
    {result.venues.length ? <ul className="pubComparisonResultList">{result.venues.map((venue) => <li className="pubComparisonResult" key={venue.id}>
      <h3>{venue.name}</h3>
      <p className="pubComparisonMeta">{(venue.distanceKm * 1000).toFixed(0)}&nbsp;m away{venue.address ? ` · ${venue.address}` : ""}</p>
      <p className="pubComparisonTotal">{comparisonMoney(venue.totalPence!, venue.id)}
        {result.origin.totalPence !== null ? <span className="pubComparisonMeta">
          {result.origin.totalPence === venue.totalPence ? "Same total"
            : `${comparisonMoney(Math.abs(result.origin.totalPence - venue.totalPence!), venue.id)} ${result.origin.totalPence > venue.totalPence! ? "less" : "more"}`}
        </span> : null}
      </p>
      {venue.items.filter((item) => item.substituted).map(({ requested, evidence }) => (
        <p key={comparisonDrinkKey(requested)}>Second choice: {evidence?.drinkLabel}, {evidence?.serving} instead of {requested.drinkLabel}.</p>
      ))}
      <Button variant="secondary" type="button" disabled={busy} onClick={() => compare(venue.id)}>Compare {venue.name}</Button>
    </li>)}</ul> : <p>No other complete orders found in this area{budget ? " within your budget" : ""}.</p>}
  </section>;
}

export default function PubComparisonForm() {
  const { user, accountRevision, identityResolved } = useAuth();
  return <ComparisonPollSession key={`${accountRevision}:${user?.id ?? "guest"}`}>
    <ComparisonSession owner={identityResolved ? user?.id ?? "guest" : null} />
  </ComparisonPollSession>;
}

function ComparisonDetails({ catalogue, selected, onChange }: {
  catalogue?: PubComparisonCatalogue; selected: string; onChange: (id: string) => void;
}) {
  const points = catalogue?.meetingPoints ?? [];
  const sending = useComparisonSending();
  return <fieldset disabled={sending}>
    <legend>{points.length ? "Compare the walk" : "Your comparison"}</legend>
    {points.length ? <>
      <label htmlFor="comparison-meeting-point">Public meeting point, optional</label>
      <select id="comparison-meeting-point" value={selected} onChange={(event) => onChange(event.target.value)}>
        <option value="">Compare prices only</option>
        {points.map((point) => <option key={point.id} value={point.id}>{point.name}</option>)}
      </select>
    </> : null}
    <p>Your last submitted order stays in this tab for up to two hours, so you can return from the map. PUBMAXX sends your choices to its comparison service but does not save an order on its servers or create a round.</p>
    <p>If your browser blocks tab storage, keep this page open to retain your choices.</p>
  </fieldset>;
}

function drinkOption(drink?: PubComparisonCatalogue["drinks"][number]) {
  return drink ? `${categoryLabel(drink.category)}: ${drink.drinkLabel}, ${drink.serving}` : "Choose a listed drink";
}

function DrinkChooser({ currentCatalogue, currentCatalogueError, order, onAdd }: {
  currentCatalogue?: PubComparisonCatalogue;
  currentCatalogueError?: string;
  order: PubComparisonOrderLine[];
  onAdd: (line: PubComparisonOrderLine) => void;
}) {
  const [drinkKey, setDrinkKey] = useState("");
  const [quantity, setQuantity] = useState(1);
  const chosenDrink = currentCatalogue?.drinks.find((drink) => drink.key === drinkKey);
  const alreadyAdded = chosenDrink && order.some((line) => comparisonDrinkKey(line) === chosenDrink.key);
  return <>
    {!currentCatalogue ? currentCatalogueError ? null : <p role="status">Loading listed drinks…</p> : currentCatalogue.drinks.length === 0 ? <p>No comparable named drinks and servings are recorded for these pubs. Choose another pub or open its menu.</p>
      : <>
        {currentCatalogue.coverage === "partial" ? <p>Some price records could not be read. The available choices may be incomplete.</p> : null}
        <label htmlFor="comparison-drink">Drink and serving</label>
        <DrinkSelect id="comparison-drink" value={chosenDrink ? drinkKey : ""} label={drinkOption(chosenDrink)} onChange={setDrinkKey}>
          <option value="">{drinkOption()}</option>
          {currentCatalogue.drinks.map((drink) => <option key={drink.key} value={drink.key}>{drinkOption(drink)}</option>)}
        </DrinkSelect>
        <label htmlFor="comparison-quantity">Number in your order</label>
        <div className="pubComparisonQuantity">
          <input id="comparison-quantity" type="number" min={1} max={PUB_COMPARISON_MAX_QUANTITY} step={1} value={quantity}
            onChange={(event) => setQuantity(Number(event.target.value))} />
          <Button variant="secondary" type="button" disabled={!chosenDrink || Boolean(alreadyAdded) || order.length >= PUB_COMPARISON_MAX_LINES
            || !Number.isInteger(quantity) || quantity < 1 || quantity > PUB_COMPARISON_MAX_QUANTITY}
            onClick={() => { if (chosenDrink) onAdd({
              category: chosenDrink.category, drinkLabel: chosenDrink.drinkLabel, serving: chosenDrink.serving, quantity,
            }); }}>Add to order</Button>
        </div>
      </>}
  </>;
}

type StartFailure = { seed: PubComparisonSeed; message: string };

function ComparisonStartStatus({ starting, startFailure, onRetry }: {
  starting: boolean;
  startFailure: StartFailure | null;
  onRetry: (seed: PubComparisonSeed) => void;
}) {
  return <>
    {starting ? <p role="status">Finding nearby pubs with this drink…</p> : null}
    {startFailure ? <div role="alert">
      <p>{startFailure.seed.drinkLabel}{startFailure.seed.serving ? `, ${startFailure.seed.serving}` : ""}. {startFailure.message}</p>
      <Button variant="secondary" type="button" onClick={() => onRetry({ ...startFailure.seed })}>
        Try this drink again
      </Button>
    </div> : null}
  </>;
}

function PubChooser({ selected, catalogue, request, prices, noListedDrinks, onAdd, onRemove }: {
  prices?: PubComparisonSeedResult["prices"];
  selected: SearchHit[];
  catalogue?: PubComparisonCatalogue;
  request: PubComparisonRequest;
  noListedDrinks: boolean;
  onAdd: (hit: SearchHit) => void;
  onRemove: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ query: "", hits: [], message: "" });
  const [searchCache, setSearchCache] = useState(() => new Map<string, SearchState>());
  const { signedOut } = useViewerSession();
  const sending = useComparisonSending();
  const visibleSearch = searchCache.get(query.trim()) ?? search;

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    if (searchCache.has(trimmed)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch(`/api/venue-search?q=${encodeURIComponent(trimmed)}&scope=pub-comparison`, { signal: controller.signal })
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw new Error(errorMessageFrom(body, "Could not search pubs."));
          const hits: SearchHit[] = Array.isArray(body.venues) ? body.venues.filter((hit: SearchHit) =>
            typeof hit.id === "string" && typeof hit.name === "string" && typeof hit.area === "string") : [];
          if (!controller.signal.aborted) {
            const next = { query: trimmed, hits, message: "" };
            setSearchCache((previous) => {
              const cache = new Map(previous);
              if (cache.size >= 20) cache.delete(cache.keys().next().value!);
              cache.set(trimmed, next);
              return cache;
            });
            setSearch(next);
          }
        }).catch(() => {
          if (!controller.signal.aborted) setSearch({ query: trimmed, hits: [], message: offlineOrMessage("Could not search pubs. Try another search.") });
        });
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, searchCache]);

  const drink = prices && request.order[0];
  return <fieldset disabled={sending}>
    <legend>{drink ? `${drink.drinkLabel} · ${drink.serving}` : "Choose two or three pubs"}</legend>
    {selected.length < PUB_COMPARISON_MAX_VENUES ? <>
      {!drink && <p>Search by pub name. Add a town to find the right branch.</p>}
      <label htmlFor="comparison-pub-search">Pub name</label>
      <input id="comparison-pub-search" type="search" maxLength={80} value={query} autoComplete="off"
        onChange={(event) => setQuery(event.target.value)} />
      {query.trim().length >= 2 ? <div aria-live="polite">
        {visibleSearch.query !== query.trim() ? <p>Searching pubs…</p> : visibleSearch.message ? <p role="alert">{visibleSearch.message}</p>
          : visibleSearch.hits.length === 0 ? <p>No pubs matched that name. Try the pub name on its own.</p> : <ul className="pubComparisonChoices" aria-label="Pub search results">
            {visibleSearch.hits.map((hit) => {
              const currency = currencyForVenueId(hit.id);
              const label = hit.area ? `${hit.name}, ${hit.area}` : hit.name;
              if (selected[0] && currencyForVenueId(selected[0].id) !== currency) {
                return <li key={hit.id}>{label}
                  <p className="pubComparisonMeta">Prices in {currency === "EUR" ? "euros" : "pounds"}. Choose pubs that use the same currency.</p>
                </li>;
              }
              return <li key={hit.id}><Button variant="secondary" type="button"
                disabled={selected.some((row) => row.id === hit.id)}
                onClick={() => { onAdd(hit); setQuery(""); }}>
                Add {label}
              </Button></li>;
            })}
          </ul>}
      </div> : null}
    </> : null}
    <ul className="pubComparisonSelected" aria-label="Selected pubs">
      {selected.map((hit) => {
        const venue = catalogue?.venues.find((row) => row.id === hit.id);
        const address = venue?.address || hit.area;
        const price = prices?.[hit.id];
        return <li key={hit.id}><span><strong>{venue?.name ?? hit.name}</strong>{address ? <span className="pubComparisonMeta">, {address}</span> : null}</span>
          {price != null && <strong className="pubComparisonAmount">{comparisonMoney(price, hit.id)}</strong>}
          <Button variant="ghost" type="button" aria-label={`Remove ${venue?.name ?? hit.name}${venue?.address ? `, ${venue.address}` : ""}`}
            onClick={() => onRemove(hit.id)}>Remove</Button>
        </li>;
      })}
    </ul>
    {noListedDrinks ? <p role="status">{catalogue?.coverage === "partial"
      ? "We couldn’t check all the drink prices here."
      : "We have no listed drinks to compare here."}</p> : null}
    {catalogue && selected.length >= 2 && !request.order.length ? <>
      {catalogue.venues.length === 2 ? <details key={request.venueIds.join(",")} className="pubPairQuick">
        <summary><span aria-hidden="true">💬 </span>{signedOut ? "Ask without signing in" : "Ask your group"}</summary>
        <PubComparisonShare venues={catalogue.venues} quick />
      </details> : null}
      {signedOut && <p>Sign in to let your mates vote here.</p>}
      <ComparisonVoteLink ids={request.venueIds}>Start a pub vote</ComparisonVoteLink>
    </> : null}
  </fieldset>;
}

function ComparisonSession({ owner }: { owner: string | null }) {
  const sending = useComparisonSending();
  const [selected, setSelected] = useState<SearchHit[]>([]);
  const [order, setOrder] = useState<PubComparisonOrderLine[]>([]);
  const [meetingPointId, setMeetingPointId] = useState("");
  const [result, setResult] = useState<{ key: string; value: PubComparisonResponse } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startFailure, setStartFailure] = useState<StartFailure | null>(null);
  const [retrySeed, setRetrySeed] = useState<PubComparisonSeed | null>(null);
  const [initialMenu, setInitialMenu] = useState<PubComparisonSeedResult | null>(null);
  const [nearby, setNearby] = useState<{ key: string; value: NearbyPubComparisonResult } | null>(null);
  const [nearbyBusy, setNearbyBusy] = useState(false);
  const [budget, setBudget] = useState("");
  const currency = selected.length ? currencyForVenueId(selected[0]!.id) : "GBP";
  const [alternative, setAlternative] = useState<{ key: string; value: PubComparisonResponse } | null>(null);
  const submitRef = useRef<AbortController | null>(null);
  const nearbyRef = useRef<AbortController | null>(null);
  const viewedRef = useRef(false);
  const restoredOwnerRef = useRef<string | null>(null);
  const inputsChangedRef = useRef(false);
  const venueKey = selected.map((venue) => venue.id).join(",");
  // The initial comparison already has the menu for the selected pubs.
  const { catalogue, error: currentCatalogueError, retry: retryCatalogue } = usePubComparisonCatalogue(
    venueKey && !initialMenu ? venueKey : null,
  );
  const currentCatalogue = initialMenu ?? catalogue;
  const form = useComparisonMap(currentCatalogue?.origin);
  const noListedDrinks = currentCatalogue?.drinks.length === 0 && order.length === 0;
  const meetingAvailable = currentCatalogue?.meetingPoints.some((point) => point.id === meetingPointId);
  const request = useMemo<PubComparisonRequest>(() => ({
    venueIds: selected.map((venue) => venue.id), order,
    ...(meetingAvailable ? { meetingPointId } : {}),
  }), [selected, order, meetingPointId, meetingAvailable]);
  const requestKey = JSON.stringify(request);
  const visibleResult = result?.key === requestKey ? result.value : null;
  const prices = initialMenu?.request.order === order ? initialMenu.prices : undefined;
  const nearbyKey = JSON.stringify({ requestKey, budget });
  const visibleNearby = nearby?.key === nearbyKey ? nearby.value : null;

  useEffect(() => {
    if (inputsChangedRef.current || window.location.hash !== "#compare-pubs") return;
    const panel = form.current?.closest("#compare-pubs[open]");
    // The link opens before the form and the selected menus give the panel its height.
    if (panel && !panel.closest("details:not([open])")) panel.scrollIntoView({ block: "start" });
  }, [form, initialMenu]);

  useEffect(() => {
    if (!viewedRef.current) { viewedRef.current = true; trackEvent("pub_comparison_viewed"); }
    return () => { submitRef.current?.abort(); nearbyRef.current?.abort(); };
  }, []);

  useEffect(() => {
    if (alternative?.key === nearbyKey) document.getElementById("comparison-result-title")?.focus();
  }, [alternative, nearbyKey]);

  useEffect(() => {
    if (!owner || (restoredOwnerRef.current === owner && !retrySeed)) return;
    const fromPal = !retrySeed && window.location.hash === "#compare-pubs" ? takePalComparison(owner) : null;
    if (fromPal && !inputsChangedRef.current) {
      clearComparisonSeed();
      restoredOwnerRef.current = owner;
      setSelected(fromPal.venueIds.map((id) => ({ id, name: "Selected pub", area: "" })));
      setBudget(fromPal.budget);
      return;
    }
    const seed = retrySeed ?? readComparisonSeed();
    if (seed) {
      const controller = new AbortController();
      void Promise.resolve().then(() => {
        if (!controller.signal.aborted && !inputsChangedRef.current) {
          setStarting(true);
          setStartFailure(null);
        }
      });
      void fetch("/api/pub-comparison", { method: "POST", headers: { "content-type": "application/json" },
        cache: "no-store", body: JSON.stringify({ seed }), signal: controller.signal })
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw new Error(errorMessageFrom(body, "Could not start the comparison."));
          return body as PubComparisonSeedResult;
        }).then((body) => {
          if (controller.signal.aborted) return;
          if (!retrySeed) clearComparisonSeed();
          restoredOwnerRef.current = owner;
          if (inputsChangedRef.current) return;
          // Older API versions return only the venues and order. Fetch their menu as usual.
          if (body.status === "ready") setInitialMenu(body);
          setSelected(body.venues.map((venue) => ({ id: venue.id, name: venue.name, area: venue.address ?? venue.borough })));
          setOrder(body.request.order);
          if (!body.request.order.length) setError("Choose a listed drink and serving for this pub.");
        }).catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          if (!retrySeed) clearComparisonSeed();
          restoredOwnerRef.current = owner;
          if (inputsChangedRef.current) return;
          const message = offlineOrMessage(cause instanceof Error ? cause.message : "Could not start the comparison.");
          setStartFailure({ seed, message });
        }).finally(() => { if (!controller.signal.aborted) setStarting(false); });
      return () => controller.abort();
    }
    const draft = readComparisonDraft(owner);
    if (!draft) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || inputsChangedRef.current) return;
      restoredOwnerRef.current = owner;
      setSelected(draft.venueIds.map((id) => ({ id, name: "Selected pub", area: "" })));
      setOrder(draft.order);
      setMeetingPointId(draft.meetingPointId ?? "");
      setBudget(draft.budgetPence === undefined ? "" : (draft.budgetPence / 100).toFixed(2));
    });
    return () => { active = false; };
  }, [owner, retrySeed]);

  function changeInputs(work: () => void) {
    inputsChangedRef.current = true;
    setStartFailure(null);
    submitRef.current?.abort();
    submitRef.current = null;
    nearbyRef.current?.abort();
    nearbyRef.current = null;
    setNearbyBusy(false);
    setAlternative(null);
    setBusy(false);
    setError("");
    work();
  }

  async function findNearby() {
    if (!order.length || nearbyBusy || nearbyRef.current) return;
    const amount = budgetInPence(budget);
    if (amount === null) {
      setError(currency === "EUR" ? "Enter a budget in euros and cents." : "Enter a budget in pounds and pence.");
      return;
    }
    const controller = new AbortController();
    submitRef.current?.abort();
    submitRef.current = null;
    setBusy(false);
    nearbyRef.current = controller;
    setNearbyBusy(true); setError(""); setAlternative(null);
    try {
      const response = await fetch("/api/pub-comparison", { method: "POST", headers: { "content-type": "application/json" },
        cache: "no-store", signal: controller.signal, body: JSON.stringify({ nearby: {
          request: { venueIds: request.venueIds, order: request.order }, excludedVenueIds: [],
          ...(amount !== undefined ? { budgetPence: amount } : {}),
        } }) });
      const body = await response.json();
      if (!response.ok) throw new Error(errorMessageFrom(body, "Could not find nearby pubs."));
      if (!controller.signal.aborted) setNearby({ key: nearbyKey, value: body as NearbyPubComparisonResult });
    } catch (cause) {
      if (!controller.signal.aborted) setError(offlineOrMessage(cause instanceof Error ? cause.message : "Could not find nearby pubs."));
    } finally {
      if (!controller.signal.aborted) setNearbyBusy(false);
      if (nearbyRef.current === controller) nearbyRef.current = null;
    }
  }

  async function compareAlternative(id: string) {
    if (submitRef.current) return;
    const controller = new AbortController();
    submitRef.current = controller; setBusy(true); setError("");
    try {
      const value = await fetchPubComparison({ ...request, venueIds: [request.venueIds[0]!, id] }, controller.signal);
      if (!controller.signal.aborted) {
        if (owner) saveComparisonDraft(draftWithBudget(request, budget), owner);
        setAlternative({ key: nearbyKey, value });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(offlineOrMessage(cause instanceof Error ? cause.message : "Could not compare these pubs."));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (submitRef.current === controller) submitRef.current = null;
    }
  }

  async function compare(event: FormEvent) {
    event.preventDefault();
    if (selected.length < 2 || !order.length || busy || sending || submitRef.current) return;
    const controller = new AbortController();
    submitRef.current = controller;
    setBusy(true);
    setError("");
    setAlternative(null);
    try {
      const body = await fetchPubComparison(request, controller.signal);
      if (controller.signal.aborted) return;
      setResult({ key: requestKey, value: body });
      if (owner) saveComparisonDraft(draftWithBudget(request, budget), owner);
      trackEvent(body.completeVenueCount >= 2 ? "pub_comparison_ready" : "pub_comparison_incomplete");
    } catch (cause) {
      if (!controller.signal.aborted) setError(offlineOrMessage(cause instanceof Error ? cause.message : "Could not compare this order. Try again."));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (submitRef.current === controller) submitRef.current = null;
    }
  }

  return <>
    <ComparisonStartStatus starting={starting} startFailure={startFailure} onRetry={setRetrySeed} />
    <form ref={form} className="pubComparisonForm" onSubmit={(event) => void compare(event)}>
      <PubChooser selected={selected} catalogue={currentCatalogue} request={request} prices={prices} noListedDrinks={noListedDrinks}
        onAdd={(hit) => changeInputs(() => {
          setInitialMenu(null);
          setSelected((rows) => [...rows, hit]);
        })}
        onRemove={(id) => changeInputs(() => {
          if (selected.length === 1) setBudget("");
          setInitialMenu(null);
          setSelected((rows) => rows.filter((row) => row.id !== id));
        })} />

      {currentCatalogueError ? <div role="alert"><p>{currentCatalogueError}</p><p>Load the drinks again, or try a different pub.</p><Button variant="secondary" type="button" onClick={retryCatalogue}>Retry listed drinks</Button></div> : null}
      {selected.length > 0 && !noListedDrinks ? <fieldset disabled={sending}>
        <legend>Compare your order</legend>
        <p>Choose exact drinks and servings. Alcohol-free drinks, soft drinks and coffee appear when a menu records them.</p>
        <DrinkChooser currentCatalogue={currentCatalogue} currentCatalogueError={currentCatalogueError} order={order}
          onAdd={(line) => changeInputs(() => setOrder((lines) => [...lines, line]))} />
        <ul className="pubComparisonSelected" aria-label="Your order">
          {order.map((line) => <li key={comparisonDrinkKey(line)}>
            <span>{line.quantity} × {line.drinkLabel}, {line.serving}
              <SecondChoice line={line} drinks={currentCatalogue?.drinks ?? []}
                onChange={(value) => changeInputs(() => setOrder((lines) => lines.map((row) =>
                  row === line ? { ...row, alternativeLabel: value || undefined } : row)))} />
            </span>
            <Button variant="ghost" type="button" aria-label={`Remove ${line.drinkLabel}, ${line.serving}`}
              onClick={() => changeInputs(() => setOrder((lines) => lines.filter((row) => comparisonDrinkKey(row) !== comparisonDrinkKey(line))))}>Remove</Button>
          </li>)}
        </ul>
        <label htmlFor="comparison-budget">Maximum order total per pub, optional ({currencySymbol(currency)})</label>
        <input id="comparison-budget" type="number" min="0.01" max="10000" step="0.01" value={budget}
          onChange={(event) => changeInputs(() => setBudget(event.target.value))} />
        <p><Button variant="secondary" type="button" disabled={!order.length || nearbyBusy}
          onClick={() => void findNearby()}>{nearbyBusy ? "Finding pubs…" : "Find nearby pubs for this order"}</Button></p>
        <NearbyResults result={visibleNearby} budget={budget} busy={busy} compare={(id) => void compareAlternative(id)} />
      </fieldset> : null}

      {!noListedDrinks ? <>
        <ComparisonDetails catalogue={currentCatalogue} selected={meetingPointId}
          onChange={(value) => changeInputs(() => setMeetingPointId(value))} />
        <Button type="submit" data-primary-action="" disabled={selected.length < 2 || order.length === 0 || busy || sending}>{busy ? "Comparing…" : "Compare these pubs"}</Button>
      </> : null}
      {error ? <p role="alert">{error}</p> : null}
    </form>
    {alternative?.key === nearbyKey ? (
      <PubComparisonResults
        key={`nearby:${nearbyKey}:${alternative.value.venues.map((venue) => venue.id).join(",")}`}
        result={alternative.value}
      />
    ) : visibleResult ? <PubComparisonResults key={requestKey} result={visibleResult} /> : null}
  </>;
}

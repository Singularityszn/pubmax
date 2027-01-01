"use client";

import PalVisitNotes from "@/components/pal/PalVisitNotes";
import { PalPubChoices } from "./PalPubChoices";
import { withRoundHeadcount } from "@/lib/concierge/roundBudget";
import { SEAT_TERMS, QUIET_TERMS } from "@/lib/concierge/quietTerms";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { safePriceSourceHref } from "@/lib/priceSourceLink";
import type { Route } from "next";

import PalCardPrice from "@/components/pal/PalCardPrice";
import { useRouter } from "next/navigation";
import { ArrowUp, MapPin } from "lucide-react";

import PalChatCompanion from "./PalChatCompanion";
import PalDraft from "./PalDraft";
import PalChatInput from "./PalChatInput";
import PalThinkingSteps from "./PalThinkingSteps";
import PalWorkSpotDetails from "./PalWorkSpotDetails";
import PalSignInNeeded from "./PalSignInNeeded";
import PalRecommendationMap from "@/components/pal/PalRecommendationMap";
import Screen from "@/components/ui/screen";
import { Button } from "@/components/ui/button";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import { useClientReady } from "@/lib/useClientReady";
import PalSignInGate, { PalCheckingGate } from "@/components/pal/PalSignInGate";
import { captureAccountAuth } from "@/lib/accountBoundFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { trackEvent } from "@/lib/analytics";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { COFFEE_RE, FIND_DESK_RE } from "@/lib/ask/requestPolicy";
import type { AskDraftProposal, AskProposal, AskTurn } from "@/lib/ask/types";
import { occupancyReceiptLine } from "@/lib/occupancy";
import { confirmPalMemoryProposal } from "@/lib/palMemoryConfirmClient";
import { confirmOccupancyProposal } from "@/components/map/useVenueOccupancy";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { useKeyboardInset } from "@/lib/keyboardInset";
import {
  readSoftKeyboardOpen,
  serverSoftKeyboardOpen,
  subscribeSoftKeyboard,
} from "@/lib/softKeyboard";
import { rankNearMe } from "@/lib/nearMeAnswer";
import { CENTRAL_PATCH, readRememberedArea, resolveNightPatch } from "@/lib/nightPatches";
import {
  palFlyToHref,
  palKnownVenueIds,
  resolvePalVenueOpenTarget,
} from "@/lib/palOpenVenue";
import { isPlanActiveNow, readOwnedActivePlan } from "@/lib/activePlan";
import { readPlanMemberProjection } from "@/components/plan/usePlanMemberRead";
import {
  palNextStop,
  palNightStopsFrom,
  palAsksForMap,
  palVoiceMapIntent,
} from "@/lib/palVoiceTranscript";
import { palMapAskTarget, palPubAskVenue, type PalMapAskVenue } from "@/lib/palMapAsk";
import { formatPalWhen, palCardHasPriceAttribution, type PalCard } from "@/lib/palChat";
import { venueAcceptUrl, venueMapUrl, venueTableRequestUrl } from "@/lib/venueMapUrl";
import { tableRequestPartySizeInText } from "@/lib/tableRequestIntent";
import { TABLE_REQUEST_ACTION_LABEL } from "@/lib/tableRequests";
import { palRecall } from "@/lib/palRecall";
import { PalDrinkRating, PalOpenings } from "./PalMenuActions";
import { menuSearch } from "@/lib/ask/menuDiscovery";
import { cardsFromPriceSearch, palLocalityLine, resolvePalLocality, type PalLocality } from "@/lib/palLocality";
import { PAL_ASK_LIMIT, subscribePalDraft, takePalDraft } from "@/lib/palNightAsk";
import { PLAN_FIELD_LABEL } from "@/lib/planCopy";
import { isPalDraft, isPalDraftStopCard, palDraftMessage } from "@/lib/palDraft";
import { writePlanningIntent } from "@/lib/planningIntent";
import { authedActionFetch } from "@/lib/authedFetch";
import { palChatResultFromBody } from "@/lib/palChatClient";
import { palOpeningMessage } from "@/lib/palOpening";
import { createPalChatSession, PAL_CHAT_TIMEOUT_MS } from "@/lib/palChatClient";
import { clearPalChatThread, palChatMapAnswer, readPalChatThread, savePalChatThread, type PalChatEntry as Entry, type PalChatThread } from "@/lib/palChatThread";
import {
  cheapestGlanceLine,
  countTonightKinds,
  GLANCE_QUIET_EXIT,
  GLANCE_QUIET_LINE,
  tonightGlanceLine,
  tonightGlanceReceipt,
  type CheapestGlanceCard,
} from "@/lib/palGlance";
import { formatGbp } from "@/lib/formatGbp";
import { retainSlimVenuesForCity } from "@/lib/venuesSlim";
import { VibeChipButton, VibeChips } from "@/components/vibe/VibeChips";
import { VIBE_CHIPS, VIBE_PICTURES } from "@/lib/vibeChips";
import { useWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import DeskDataCredit from "@/components/nearme/DeskDataCredit";

import "./palChat.css";

function isPalOpening(entries: readonly Entry[], pending: boolean) {
  // Signing in adds a greeting before the first question.
  const first = entries[0];
  return !pending && (!first || (entries.length === 1 &&
    first.kind === "answer" && first.answer.status === "empty" && first.answer.cards.length === 0));
}

// Resolve a follow-up against the newest answer only.
function palLastAnswerVenue(entries: readonly Entry[]): {
  venue: PalMapAskVenue | null;
  palLines: string[];
} {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind !== "answer") continue;
    const { cards, message } = entry.answer;
    const cardName = (venueId: string): string | undefined => {
      const card = cards.find((row) => row.venueId === venueId);
      // A journey card is titled "Journey 1" and names the pub as its place.
      return card ? (/^Journey \d/.test(card.title) ? card.place : card.title) || undefined : undefined;
    };
    for (const proposal of entry.proposals) {
      if (isPalDraft(proposal) && proposal.stopIds[0]) {
        return { venue: { id: proposal.stopIds[0], name: proposal.stopNames[0] ?? "your first stop" }, palLines: [] };
      }
      if (proposal.kind === "open_venue") {
        return {
          venue: { id: proposal.venueId, name: cardName(proposal.venueId) ?? proposal.label.replace(/^Open\s+/, "") },
          palLines: [],
        };
      }
      if (proposal.kind === "fly_to" && proposal.venueId) {
        return {
          venue: { id: proposal.venueId, name: cardName(proposal.venueId) ?? proposal.place ?? proposal.label },
          palLines: [],
        };
      }
    }
    const card = cards.find((row) => row.venueId);
    if (card) return { venue: { id: card.venueId, name: cardName(card.venueId) ?? card.title }, palLines: [] };
    return { venue: null, palLines: [message] };
  }
  return { venue: null, palLines: [] };
}

function VenueLink({
  card,
  onOpen,
  knownVenueIds,
  children,
}: {
  card: PalCard;
  onOpen: (venueId: string) => void;
  knownVenueIds: ReadonlySet<string> | null;
  children: React.ReactNode;
}) {
  // A card is only tappable when it deep-links to a real venue on the map. The
  // static variant still renders every fact and its provenance.
  if (!card.venueId) {
    return <div className="palChatCardMain">{children}</div>;
  }
  const target = resolvePalVenueOpenTarget(card.venueId, knownVenueIds);
  const href = target.href;
  return (
    <Link<string>
      prefetch={false}
      className="palChatCardMain palChatCardBody--link"
      href={href}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onOpen(card.venueId);
      }}
    >
      {children}
    </Link>
  );
}

function ProvChip({ card }: { card: PalCard }) {
  if (palCardHasPriceAttribution(card)) return null;
  const { provenance } = card;
  const label = provenance.label;
  const href = safePriceSourceHref(provenance.url);
  if (href) {
    return (
      <a
        className="palChatProv palChatProv--link"
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(event) => event.stopPropagation()}
      >
        {label}
      </a>
    );
  }
  return <span className="palChatProv">{label}</span>;
}

// The URL also carries acceptance if session storage fails.
function acceptPalVenue(card: PalCard, locality: PalLocality | null): void {
  writePlanningIntent({
    source: "pal",
    cityId: DEFAULT_CITY_ID,
    acceptedVenueId: card.venueId,
    acceptedArea: locality?.area ?? null,
    startsAt: null,
    displayEvidence: {
      kind: card.provenance.kind === "whats-on" ? "whats-on" : "directory",
      observedAt: card.when ?? null,
    },
  });
  trackEvent("venue_accepted", { source: "pal" });
}

export function AnswerCard({
  card,
  onOpen,
  knownVenueIds = null,
  locality,
  cafeSearch = false,
  showVisits = false,
  tablePartySize = null,
  tableVenueIds = null,
}: {
  card: PalCard;
  onOpen: (venueId: string) => void;
  knownVenueIds?: ReadonlySet<string> | null;
  locality: PalLocality | null;
  cafeSearch?: boolean;
  showVisits?: boolean;
  tablePartySize?: number | null;
  tableVenueIds?: ReadonlySet<string> | null;
}) {
  const when = card.when ? formatPalWhen(card.when) : "";
  return (
    <li className="palChatCard">
      <div className="palChatCardBody">
        <VenueLink card={card} onOpen={onOpen} knownVenueIds={knownVenueIds}>
          <div className="palChatCardTop">
            <p className="palChatCardTitle">{card.title}</p>
            <PalCardPrice card={card} className="palChatCardPrice" />
          </div>
          {card.place ? (
            <p className="palChatCardPlace">
              <MapPin size={14} aria-hidden="true" />
              <span>{card.place}</span>
            </p>
          ) : null}
          {when ? <p className="palChatCardWhen">{when}</p> : null}
          {card.note ? <p className="palChatCardNote">{card.note}</p> : null}
          {card.venueId ? (
            <span className="palChatCardCta" aria-hidden="true">
              Show on map
            </span>
          ) : null}
        </VenueLink>
        {card.workSpot ? <PalWorkSpotDetails workSpot={card.workSpot} cafeSearch={cafeSearch} /> : null}
        {!cafeSearch && <div className="palChatCardMeta">
          <ProvChip card={card} />
          {card.menuEvidence?.category === "beer" && card.menuEvidence.serving === "pint" && <PalDrinkRating card={card} />}
          {[card.menuEvidence?.caloriesProvenance, card.menuEvidence?.dietaryProvenance].map((field, index) => field ? (
            <a key={index} className="palChatProv palChatProv--link" href={field.sourceUrl} target="_blank" rel="noreferrer noopener">
              {index === 0 ? "Calorie source" : "Dietary source"}: {field.source}
            </a>
          ) : null)}
          {card.confidence ? (
            <span className="palChatConfidence">{card.confidence}</span>
          ) : null}
        </div>}
      </div>
      {card.venueId && !card.mapOnly ? (
        <Link<string>
          prefetch={false}
          className="palChatCardAccept pressable"
          href={venueAcceptUrl(card.venueId, "pal")}
          onClick={() => acceptPalVenue(card, locality)}
        >
          Use this pub
        </Link>
      ) : null}
      {showVisits && card.venueId ? <PalVisitNotes venueId={card.venueId} name={card.title} /> : null}
      {tableVenueIds?.has(card.venueId) && tablePartySize !== null ? (
        <Button asChild variant="ghost">
          <Link<string>
            prefetch={false}
            href={venueTableRequestUrl(card.venueId, tablePartySize)}
            aria-label={`${TABLE_REQUEST_ACTION_LABEL} at ${card.title}`}
          >
            {TABLE_REQUEST_ACTION_LABEL}
          </Link>
        </Button>
      ) : null}
    </li>
  );
}

export default function PalChat() {
  const { user, providerAuthState, retryIdentity } = useAuth();
  const viewer = useViewerSession();
  const clientReady = useClientReady();
  if (clientReady && viewer.signedOut && !user) return <><SiteNav showSignIn={false} /><PalSignInGate /></>;
  if (!user) return <><SiteNav /><PalCheckingGate unavailable={providerAuthState === "unavailable"} retry={retryIdentity} /></>;
  return <PalChatBody key={user.id} owner={user.id} />;
}

function PalChatBody({ owner }: { owner: string }) {
  const router = useRouter();
  const { user, session, getCurrentUserId, identityResolved, identityUnavailable } = useAuth();
  const auth = captureAccountAuth(user?.id ?? null, session);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState("");
  const [hasDraft, setHasDraft] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    const receive = () => {
      if (!active) return;
      const draft = takePalDraft();
      if (draft) setQuery(draft);
      setHasDraft((current) => Boolean(draft || current));
    };
    // Next sets the first fragment when it commits the navigation.
    queueMicrotask(receive);
    const unsubscribe = subscribePalDraft(receive);
    return () => { active = false; unsubscribe(); };
  }, []);
  const [threadReady, setThreadReady] = useState(false);
  const [pending, setPending] = useState(false);
  // The answer text so far while the Pal is still writing it, "" until it starts.
  const [streamText, setStreamText] = useState("");
  const [knownVenueIds, setKnownVenueIds] = useState<ReadonlySet<string> | null>(null);
  const [tableVenueIds, setTableVenueIds] = useState<ReadonlySet<string> | null>(null);
  const inputId = useId();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const newestAnswerRef = useRef<HTMLDivElement | null>(null);
  // The composer is pinned over the foot of the page and rides up by the
  // keyboard's own inset; when the keyboard is up the tab bar has stepped
  // aside, so the bar's lane is not reserved under it.
  const keyboardInset = useKeyboardInset();
  const keyboardOpen = useSyncExternalStore(
    subscribeSoftKeyboard,
    readSoftKeyboardOpen,
    serverSoftKeyboardOpen,
  );
  const canSend = threadReady && !pending && Boolean(query.trim());
  const openingReadRef = useRef(0);
  const sessionRef = useRef<ReturnType<typeof createPalChatSession> | null>(null);
  const sessionControllerRef = useRef<AbortController | null>(null);
  const askRequestRef = useRef(0);
  const counterRef = useRef(0);
  // Every ask this thread has carried, oldest first. In-thread only.
  const priorAsksRef = useRef<string[]>([]);
  const conversationRef = useRef({ id: "", at: 0 });
  const turnsRef = useRef<AskTurn[]>([]);
  const savedEntriesRef = useRef<Entry[] | null>(null);
  const createSession = useCallback((initial?: Pick<PalChatThread, "turns" | "conversationId">) => createPalChatSession({
    signal: (sessionControllerRef.current ??= new AbortController()).signal,
    initialTurns: initial?.turns,
    initialConversationId: initial?.conversationId,
    onConversationId(id) { conversationRef.current = { id, at: Date.now() }; },
    onTurns(turns) { turnsRef.current = turns; },
  }), []);

  useEffect(() => {
    if (!owner || pending || !entries.length || entries === savedEntriesRef.current) return;
    const controller = new AbortController();
    void savePalChatThread(owner, entries, conversationRef.current.id, conversationRef.current.at, turnsRef.current, controller.signal).catch(() => {});
    savedEntriesRef.current = entries;
    return () => { controller.abort(); };
  }, [entries, pending, owner]);

  const nextId = useCallback(() => {
    counterRef.current += 1;
    return `t-${counterRef.current}`;
  }, []);

  useEffect(() => {
    if (hasDraft === null || !owner || entries.length || sessionRef.current) return;
    const request = ++openingReadRef.current;
    let active = true;
    let restoreTimeout: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const saved = await Promise.race([
          readPalChatThread(owner),
          new Promise<never>((_resolve, reject) => {
            restoreTimeout = setTimeout(() => reject(new Error("History load timed out")), PAL_CHAT_TIMEOUT_MS);
          }),
        ]);
        if (!active || request !== openingReadRef.current) return;
        setThreadReady(true);
        if (saved?.entries.length && !(hasDraft && isPalOpening(saved.entries, false))) {
          sessionRef.current = createSession(saved);
          conversationRef.current = { id: saved.conversationId, at: saved.conversationAt };
          counterRef.current = saved.entries.length;
          priorAsksRef.current = saved.priorAsks;
          turnsRef.current = saved.turns;
          savedEntriesRef.current = saved.entries;
          setEntries(saved.entries);
          return;
        }
      } catch {
        if (active && request === openingReadRef.current) {
          const failure: Entry[] = [{ kind: "error", id: nextId(), message: "Couldn't load your last chat. Start a new one." }];
          savedEntriesRef.current = failure;
          setEntries(failure);
        }
        return;
      } finally {
        clearTimeout(restoreTimeout);
      }
      if (hasDraft || owner === "anonymous" || (!identityResolved && !identityUnavailable)) return;
      let answer = palOpeningMessage("", { memories: null, taste: null });
      let conversationId = "";
      try {
        const response = await authedActionFetch("/api/pub-pal/chat", { method: "GET" }, { requiresIdentity: true });
        const body = await response.json();
        const result = palChatResultFromBody(body);
        if (response.ok && result.status !== "error") {
          answer = result.message;
          conversationId = typeof body.conversationId === "string" ? body.conversationId : "";
        }
      } catch { /* Keep an honest unavailable opening. */ }
      if (!active || request !== openingReadRef.current || sessionRef.current || priorAsksRef.current.length) return;
      const turns: AskTurn[] = [{ role: "assistant", content: answer }];
      sessionRef.current = createSession({ turns, conversationId });
      turnsRef.current = turns;
      conversationRef.current = { id: conversationId, at: Date.now() };
      setEntries([{ kind: "answer", id: nextId(), answer: { status: "empty", message: answer, cards: [] }, locality: null, proposals: [], recall: null }]);
    })();
    return () => { active = false; clearTimeout(restoreTimeout); };
  }, [owner, identityResolved, identityUnavailable, entries.length, createSession, nextId, hasDraft]);

  useEffect(() => {
    let alive = true;
    const hold = retainSlimVenuesForCity(DEFAULT_CITY_ID);
    void hold.promise
      .then((result) => {
        if (!alive) return;
        setKnownVenueIds(
          result.status === "ready" ? palKnownVenueIds(result.rows) : null,
        );
        setTableVenueIds(result.status === "ready"
          ? new Set(result.rows.filter((venue) => isPubVenueKind(venue.kind)).map((venue) => venue.id))
          : null);
      })
      .catch(() => {
        if (!alive) return;
        setKnownVenueIds(null);
        setTableVenueIds(null);
      });
    return () => {
      alive = false;
      hold.release();
    };
  }, []);

  const openVenue = useCallback(
    (venueId: string) => {
      trackEvent("concierge_result_tap");
      const target = resolvePalVenueOpenTarget(venueId, knownVenueIds);
      router.push<string>(target.href);
    },
    [knownVenueIds, router],
  );

  const atStart = isPalOpening(entries, pending);
  const reviewing = atStart && hasDraft === true;
  const opening = atStart && hasDraft === false && threadReady;

  // Keep the newest turn in view as the transcript grows. The transcript ends
  // where its content ends (palChat.css), so the PAGE is the scroller and the
  // composer is pinned over its foot.
  const revisedRef = useRef(false);
  useEffect(() => {
    // A revised draft changes in place, so the page stays where the reader is.
    if (revisedRef.current) {
      revisedRef.current = false;
      return;
    }
    if (atStart || document.activeElement?.matches(".palChatMap")) return;
    const last = entries.at(-1);
    if (!pending && last?.kind === "answer" && (last.answer.cards.length > 0 || last.proposals.some(isPalDraft)) && newestAnswerRef.current?.scrollIntoView) {
      newestAnswerRef.current.scrollIntoView({ block: "start" });
      return;
    }
    const page = document.documentElement;
    if (page.scrollHeight <= window.innerHeight) return;
    window.scrollTo({ top: page.scrollHeight });
  }, [atStart, entries, pending, streamText, keyboardInset]);

  // "Show me the map", or "next stop" while a planned night is on, is the
  // person asking to GO to the map, so it goes there (the same decision the
  // voice panel makes, palVoiceMapIntent) instead of reaching the Pal, which
  // can only answer it in words. Any later ask retires a next-stop read.
  // "Take me there" and "where is The Lamb?" open that one pub when the chat
  // can name it, and otherwise reach the Pal, unless they ask for the map too.
  const mapAskRef = useRef(0);
  const slimHoldsRef = useRef(new Set<() => void>());
  useEffect(() => () => {
    askRequestRef.current += 1;
    mapAskRef.current += 1;
    sessionControllerRef.current?.abort();
    sessionControllerRef.current = null;
    for (const release of slimHoldsRef.current) release();
    slimHoldsRef.current.clear();
  }, []);
  const entriesRef = useRef<Entry[]>([]);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);
  const openMapFromAsk = useCallback(
    async (text: string): Promise<boolean> => {
      const request = ++mapAskRef.current;
      const accountSignal = readProviderAccountSignal();
      const plan = readOwnedActivePlan(getCurrentUserId());
      const intent = palVoiceMapIntent(text, isPlanActiveNow(plan, Date.now()));
      if (!intent) return false;
      if (intent === "map") {
        const current = palChatMapAnswer(entriesRef.current);
        const map = scrollRef.current?.querySelector<HTMLElement>(".palChatMap");
        if (current && current.answer.cards.some((card) => card.venueId) && map) {
          setEntries((prev) => [...prev, { kind: "user", id: nextId(), text }]);
          setQuery((value) => value.trim() === text ? "" : value);
          map.focus({ preventScroll: true });
          map.scrollIntoView({ block: "center" });
          return true;
        }
      }
      let href: string = "/map";
      let line = "Opening the map";
      if (intent === "pub") {
        const last = palLastAnswerVenue(entriesRef.current);
        const venue = await palPubAskVenue(text, {
          lastVenue: last.venue,
          palLines: last.palLines,
          loadVenues: async () => {
            const hold = retainSlimVenuesForCity(DEFAULT_CITY_ID);
            const releaseHold = () => {
              slimHoldsRef.current.delete(releaseHold);
              hold.release();
            };
            slimHoldsRef.current.add(releaseHold);
            try {
              return (await hold.promise).rows;
            } finally {
              releaseHold();
            }
          },
        });
        if (request !== mapAskRef.current || accountSignal.aborted) return true;
        if (venue) {
          href = resolvePalVenueOpenTarget(venue.id, knownVenueIds).href;
          line = `Opening ${venue.name}`;
        } else if (palMapAskTarget(text)?.kind !== "last" || !palAsksForMap(text)) {
          return false;
        }
      }
      setEntries((prev) => [...prev, { kind: "user", id: nextId(), text }]);
      setQuery((current) => current.trim() === text ? "" : current);
      if (intent === "next-stop" && plan) {
        const body = await readPlanMemberProjection(plan.id, "refresh");
        if (request !== mapAskRef.current || accountSignal.aborted) return true;
        const next = palNextStop(palNightStopsFrom(body), plan.stopIndex);
        if (next) {
          href = next.href;
          line = `Opening ${next.venueName}`;
        }
      }
      setEntries((prev) => [
        ...prev,
        {
          kind: "answer",
          id: nextId(),
          answer: { status: "answered", message: line, cards: [] },
          locality: null,
          proposals: [],
          recall: null,
        },
      ]);
      router.push<string>(href as Route);
      return true;
    },
    [knownVenueIds, nextId, router, getCurrentUserId],
  );

  const ask = useCallback(
    async (raw: string, options: { preserveDraft?: boolean } = {}) => {
      const text = raw.trim();
      if (!text || pending || !owner || !threadReady) return;
      const request = ++askRequestRef.current;
      const accountSignal = readProviderAccountSignal();
      openingReadRef.current += 1;
      if (await openMapFromAsk(text)) return;
      if (request !== askRequestRef.current || accountSignal.aborted) return;
      sessionRef.current ??= createSession();
      // Read the recall BEFORE this ask joins the transcript, so the Pal never
      // recalls the question it is answering.
      const recall = palRecall(priorAsksRef.current, text);
      priorAsksRef.current = [...priorAsksRef.current, text].slice(-12);
      if (!options.preserveDraft) setHasDraft(false);
      setEntries((prev) => [...prev, { kind: "user", id: nextId(), text }]);
      setPending(true);
      trackEvent("concierge_ask");
      const result = await sessionRef.current(text, DEFAULT_CITY_ID, (text) => {
        if (request === askRequestRef.current && !accountSignal.aborted) setStreamText(text);
      });
      if (request !== askRequestRef.current) return;
      setPending(false);
      setStreamText("");
      if (accountSignal.aborted) return;
      if (result === null) return; // superseded by a newer ask — do nothing
      if (!options.preserveDraft && !(result.status === "error" && result.needsSignIn)) {
        setQuery((current) => current.trim() === text ? "" : current);
      }
      if (result.status === "error") {
        setEntries((prev) => [
          ...prev,
          {
            kind: "error",
            id: nextId(),
            message: result.message,
            needsSignIn: result.needsSignIn,
            retryQuery: text,
          },
        ]);
        return;
      }
      const locality = menuSearch(text) ? null : resolvePalLocality(result.routedQuery ?? text, readRememberedArea(), result.toolsUsed ?? [], result.cards.length, cardsFromPriceSearch(result));
      const proposals =
        result.status === "answered" || result.status === "empty"
          ? result.proposals ?? []
          : [];
      setEntries((prev) => [
        ...prev,
        { kind: "answer", id: nextId(), answer: result, locality, proposals, recall },
      ]);
    },
    [nextId, openMapFromAsk, pending, createSession, owner, threadReady],
  );

  const dismissProposal = useCallback((entryId: string, proposalId: string) => {
    setEntries((prev) =>
      prev.map((entry) => {
        if (entry.kind !== "answer" || entry.id !== entryId) return entry;
        return {
          ...entry,
          proposals: entry.proposals.filter((p) => p.id !== proposalId),
        };
      }),
    );
  }, []);

  const reviseDraft = useCallback((entryId: string, next: AskDraftProposal) => {
    revisedRef.current = true;
    setEntries((prev) => prev.map((entry) => entry.kind !== "answer" || entry.id !== entryId ? entry : {
      ...entry,
      answer: {
        ...entry.answer,
        message: palDraftMessage(entry.answer.message, entry.proposals),
        cards: entry.answer.cards.filter((card) => !isPalDraftStopCard(card)),
      },
      proposals: entry.proposals.flatMap((proposal) => proposal.id === next.id ? [next] : proposal.kind === "open_venue" ? [] : [proposal]),
    }));
  }, []);

  const dismissDraft = useCallback((entryId: string) => {
    revisedRef.current = true;
    setEntries((prev) => prev.map((entry) => entry.kind !== "answer" || entry.id !== entryId ? entry : {
      ...entry,
      answer: { ...entry.answer, message: "Draft dismissed.", cards: entry.answer.cards.filter((card) => !isPalDraftStopCard(card)) },
      proposals: entry.proposals.filter((proposal) => !isPalDraft(proposal) && proposal.kind !== "open_venue"),
    }));
  }, []);

  const confirmProposal = useCallback((proposal: AskProposal, entryId?: string) => {
    if (proposal.kind === "open_venue") {
      openVenue(proposal.venueId);
      return;
    }
    trackEvent("concierge_result_tap");
    if (proposal.kind === "fly_to") {
      router.push<string>(palFlyToHref(proposal, knownVenueIds));
      return;
    }
    if (proposal.kind === "report_occupancy") {
      void (async () => {
        const result = await confirmOccupancyProposal(
          { venueId: proposal.venueId, level: proposal.level },
          auth,
          "pal",
        );
        if (!result.ok && result.needsSignIn) {
          router.push("/login?mode=signin&from=/pal/chat");
          return;
        }
        if (!result.ok) {
          setEntries((prev) => [
            ...prev,
            { kind: "error", id: nextId(), message: result.error },
          ]);
          return;
        }
        const level = result.reading.now ?? proposal.level;
        const age = result.reading.ageMinutes ?? 0;
        setEntries((prev) => [
          ...prev,
          {
            kind: "answer",
            id: nextId(),
            answer: {
              status: "answered",
              message: occupancyReceiptLine(level, age),
              cards: [],
            },
            locality: null,
            proposals: [],
            recall: null,
          },
        ]);
        if (entryId) dismissProposal(entryId, proposal.id);
      })();
      return;
    }
    if (proposal.kind === "remember_memory") {
      void (async () => {
        const result = await confirmPalMemoryProposal(
          {
            id: proposal.id,
            memoryKind: proposal.memoryKind,
            value: proposal.value,
            relation: proposal.relation,
            supersedesMemoryId: proposal.supersedesMemoryId,
            supersedesValue: proposal.supersedesValue,
          },
          auth,
        );
        if (!result) return;
        if (!result.ok && result.needsSignIn) {
          router.push("/login?mode=signin&from=/pal/chat");
          return;
        }
        if (!result.ok) {
          setEntries((prev) => [
            ...prev,
            { kind: "error", id: nextId(), message: result.error },
          ]);
          return;
        }
        setEntries((prev) => [
          ...prev,
          {
            kind: "answer",
            id: nextId(),
            answer: {
              status: "answered",
              message:
                proposal.relation === "delete"
                  ? `Forgotten: ${proposal.value}`
                  : proposal.relation === "update"
                    ? `Updated. I'll remember: ${proposal.value}`
                    : `Saved. I'll remember: ${proposal.value}`,
              cards: [],
            },
            locality: null,
            proposals: [],
            recall: null,
          },
        ]);
        if (entryId) dismissProposal(entryId, proposal.id);
      })();
    }
  }, [auth, dismissProposal, knownVenueIds, nextId, openVenue, router]);

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void ask(query);
    },
    [ask, query],
  );

  // Vibe deep link (?ask=...): a Tonight vibe chip can hand its preset ask to
  // this surface pre-fired. Read from location once on mount — a client-only,
  // fire-once concern, so plain location.search avoids wrapping the page in a
  // useSearchParams Suspense boundary. The ref (not `pending`) guards double
  // fire under StrictMode re-mounts.
  const autoAskedRef = useRef(false);
  useEffect(() => {
    // The one shot is spent inside the deferred callback, so a cleanup that
    // clears the timer (a development StrictMode replay) leaves it for the
    // next run instead of dropping the linked question.
    if (!owner || !threadReady || hasDraft !== false || autoAskedRef.current) return;
    const preset = new URLSearchParams(window.location.search).get("ask");
    const text = preset?.trim() ?? "";
    if (!text || text.length > PAL_ASK_LIMIT) return;
    // Defer out of the effect body (React 19 idiom, as TonightClient's
    // settle()): ask() sets state, which must not run synchronously here.
    const timer = setTimeout(() => {
      if (autoAskedRef.current) return;
      autoAskedRef.current = true;
      if (priorAsksRef.current.at(-1) !== text) void ask(text);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once after owner and history settlement
  }, [owner, threadReady, hasDraft]);

  const mappedAnswer = palChatMapAnswer(entries);
  const mappedAnswerId = mappedAnswer?.answer.cards.some((card) => card.venueId) ? mappedAnswer.id : undefined;
  // Tonight-at-a-glance data: the same /api/whats-on spine the map fetches,
  // enabled only before the first question (one light fetch; the glance
  // leaves the moment the conversation starts).
  const glance = useWhatsOnTonight(opening);
  const glanceLine = useMemo(
    () => tonightGlanceLine(countTonightKinds(glance.rows)),
    [glance.rows],
  );

  // Cheapest-pint glance row (judge-w2 polish item 1): the second honest value
  // row for the first-open gap. One slim-index load while the transcript is
  // empty, ranked from the remembered patch (or central London) through the
  // SAME rankNearMe answer Near me serves. Silent on any failure — the glance
  // never apologises.
  const [cheapest, setCheapest] = useState<{
    areaLabel: string;
    card: CheapestGlanceCard;
  } | null>(null);
  useEffect(() => {
    if (!opening || cheapest) return;
    let alive = true;
    const hold = retainSlimVenuesForCity(DEFAULT_CITY_ID);
    void hold.promise
      .then((result) => {
        const slim = result.rows;
        if (!alive || slim.length === 0) return;
        const remembered = readRememberedArea();
        const patch =
          (remembered?.kind === "patch" ? resolveNightPatch(remembered.id) : null) ??
          CENTRAL_PATCH;
        const answer = rankNearMe(patch.lat, patch.lng, slim);
        const card = answer.cards[0];
        if (!card) return;
        const listed = slim.find((row) => row.id === card.id);
        setCheapest({
          areaLabel: patch.label,
          card: {
            id: card.id,
            scope: answer.scope,
            priceSource: listed?.priceSource,
            priceObservedAt: listed?.priceObservedAt,
            name: card.name,
            cheapestPrice: card.cheapestPrice,
            // The ranker measured from the middle of the area, not from the
            // reader, and nobody has shared where they are. "About 11 min on
            // foot" would read as their walk, so the line names no minutes.
            walkMinutes: null,
          },
        });
      })
      .catch(() => {
        // Slim index unavailable: render nothing, the ask path owns honesty.
      });
    return () => {
      alive = false;
      hold.release();
    };
  }, [opening, cheapest]);
  const cheapestLine = useMemo(
    () => (cheapest ? cheapestGlanceLine(cheapest.areaLabel, cheapest.card, formatGbp) : null),
    [cheapest],
  );

  return (
    <>
      <SiteNav />
      <Screen
        as="main"
        id="main"
        className="palChat"
        title="Ask Pub Pal"
        titleId="pal-chat-title"
        secondary={reviewing ? undefined : <Link prefetch={false} href="/pal">Pub Pal settings</Link>}
      >

      {hasDraft !== null && !reviewing && <PalChatCompanion owner={owner} state={pending ? streamText ? "speaking" : "thinking" : "idle"} />}

      {!atStart ? <button type="button" className="palChatReset" disabled={pending} onClick={() => {
        openingReadRef.current += 1;
        if (owner) clearPalChatThread(owner);
        mapAskRef.current += 1;
        askRequestRef.current += 1;
        sessionControllerRef.current?.abort();
        sessionControllerRef.current = null;
        sessionRef.current = null;
        priorAsksRef.current = [];
        conversationRef.current = { id: "", at: 0 };
        turnsRef.current = [];
        savedEntriesRef.current = null;
        counterRef.current = 0;
        setEntries([]);
        setThreadReady(true);
        if (!hasDraft) setQuery("");
        document.getElementById(inputId)?.focus();
      }}>New chat</button> : null}

      <div className="palChatScroll" ref={scrollRef} hidden={reviewing}>
        <div className="palChatTranscript" aria-live="polite">
          {opening && !entries.length ? (
            <div className="palChatRow palChatRow--pal">
              <p className="palChatBubble">Hi. What are you planning?</p>
            </div>
          ) : null}
          {entries.map((entry, entryIndex) => {
            if (entry.kind === "user") {
              return (
                <div key={entry.id} className="palChatRow palChatRow--user">
                  <p className="palChatBubble palChatBubble--user">{entry.text}</p>
                </div>
              );
            }
            if (entry.kind === "error") {
              return (
                <div key={entry.id} className="palChatRow palChatRow--pal">
                  {entry.needsSignIn ? <PalSignInNeeded message={entry.message} retryQuery={entry.retryQuery} /> : (
                    <p className="palChatBubble palChatBubble--error" role="alert">{entry.message}</p>
                  )}
                  {entry.retryQuery && !entry.needsSignIn ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!threadReady || pending}
                      aria-label={`Ask again: ${entry.retryQuery}`}
                      onClick={() => { if (entry.retryQuery) void ask(entry.retryQuery, { preserveDraft: true }); }}
                    >
                      Ask again
                    </Button>
                  ) : null}
                </div>
              );
            }
            const { answer, locality, proposals, recall } = entry;
            const questions = entries.slice(0, entryIndex).filter((row) => row.kind === "user");
            const question = questions.at(-1);
            const request = withRoundHeadcount(question?.text ?? "", questions.at(-2)?.text);
            const tablePartySize = question ? tableRequestPartySizeInText(question.text) : null;
            const drafts = proposals.filter(isPalDraft);
            const cards = drafts.length ? answer.cards.filter((card) => !isPalDraftStopCard(card)) : answer.cards;
            const actions = proposals.filter((proposal) => !isPalDraft(proposal) && (proposal.kind !== "open_venue"
              || !answer.cards.some((card) => card.venueId === proposal.venueId)));
            const workSpot = answer.cards.find((card) => card.workSpot)?.workSpot;
            const cafeSearch = !!workSpot && cards.every(card => card.workSpot?.kind === "cafe")
              && COFFEE_RE.test(answer.routedQuery ?? request) && !FIND_DESK_RE.test(request);
            return (
              <div key={entry.id} className="palChatRow palChatRow--pal" ref={entry.id === entries.at(-1)?.id ? newestAnswerRef : undefined}>
                <p
                  className={`palChatBubble${
                    answer.status === "empty" ? " palChatBubble--empty" : ""
                  }`}
                >
                  {drafts.length ? palDraftMessage(answer.message, drafts) : answer.message}
                </p>
                {question && <PalOpenings query={question.text} answer={answer} />}
                {recall ? (
                  <p className="palChatRecall" role="note">
                    {recall.line}
                  </p>
                ) : null}
                {locality && cards.length > 0 &&
                  !answer.toolsUsed?.some(tool => tool === "whats_on" || tool === "find_desk") ? (
                  <p className="palChatLocality" role="note">
                    {palLocalityLine(locality)}
                  </p>
                ) : null}
                {entry.id === mappedAnswerId ? <PalRecommendationMap cards={answer.cards} /> : null}
                {drafts.map((draft) => (
                  <PalDraft
                    key={draft.id}
                    draft={draft} cards={answer.cards}
                    conversation={() => ({ asks: priorAsksRef.current, threadId: conversationRef.current.id })}
                    owner={owner}
                    knownVenueIds={knownVenueIds}
                    tablePartySize={tablePartySize}
                    tableVenueIds={tableVenueIds}
                    onRevise={(next) => reviseDraft(entry.id, next)}
                    onDismiss={() => dismissDraft(entry.id)}
                  />
                ))}
                {actions.length > 0 ? (
                  <ul className="palChatProposals" aria-label="Suggested actions">
                    {actions.map((proposal) => (
                      <li key={proposal.id} className="palChatProposal">
                        <button
                          type="button"
                          className="palChatProposalConfirm pressable"
                          onClick={() => confirmProposal(proposal, entry.id)}
                        >
                          {proposal.label}
                          {proposal.kind === "remember_memory" && proposal.relation === "update" && proposal.supersedesValue ? (
                            <span className="palChatProposalReplaces">Replaces: {proposal.supersedesValue}</span>
                          ) : null}
                        </button>
                        <button
                          type="button"
                          className="palChatProposalDismiss pressable"
                          onClick={() => dismissProposal(entry.id, proposal.id)}
                        >
                          Dismiss
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {proposals.some((proposal) => proposal.kind === "remember_memory") ? (
                  <p className="palChatProposalNote">
                    Saved memories are sent with each chat to Anthropic or ElevenLabs, whichever answers. You can delete them on your Pal page.
                  </p>
                ) : null}
                {cards.length > 0 ? (
                  <ul className="palChatCards">
                    {cards.map((card) => (
                      <AnswerCard
                        key={card.key}
                        card={card}
                        onOpen={openVenue}
                        knownVenueIds={knownVenueIds}
                        locality={locality}
                        cafeSearch={cafeSearch}
                        showVisits={QUIET_TERMS.test(request) || SEAT_TERMS.test(request)}
                        tablePartySize={tablePartySize}
                        tableVenueIds={tableVenueIds}
                      />
                    ))}
                  </ul>
                ) : null}
                {!drafts.length && answer.toolsUsed?.includes("search_venues") ? (
                  <PalPubChoices cards={cards} query={request} owner={owner} />
                ) : null}
                {workSpot ? <DeskDataCredit observedAt={workSpot.observedAt} cafes={cafeSearch} /> : null}
              </div>
            );
          })}

          {pending && streamText ? (
            // The answer as the Pal writes it. The cards and any proposal arrive
            // with the finished answer, which replaces this bubble in place.
            // It is not announced word by word: the finished answer is.
            <div className="palChatRow palChatRow--pal">
              <p className="palChatBubble" aria-live="off" aria-busy="true" data-testid="pal-streaming-answer">
                {streamText}
              </p>
            </div>
          ) : pending ? (
            <div className="palChatRow palChatRow--pal">
              <div className="palChatBubble palChatBubble--pending" role="status" aria-live="polite">
                <PalThinkingSteps />
                <span className="palChatSr" aria-hidden="true">Looking that up</span>
              </div>
            </div>
          ) : null}
        </div>

        {opening ? (
          /* Vibe quick-asks (docs/VIBE_LAYER_SPEC_2026-07-19.md): the chip
             label is the user's voice; the press fires the chip's parser-tuned
             preset through the same deterministic ask path as typed text. */
          <VibeChips shellClassName="palChatExamples" groupLabel="Pick a vibe">
            {VIBE_CHIPS.map((chip) => (
              <VibeChipButton
                key={chip.id}
                disabled={!threadReady || pending}
                onClick={() => {
                  trackEvent("tonight_vibe_select", { vibe: chip.id });
                  void ask(chip.ask);
                }}
              >
                <span aria-hidden="true">{VIBE_PICTURES[chip.id]}</span> {chip.label}
              </VibeChipButton>
            ))}
          </VibeChips>
        ) : null}

        {/* Tonight at a glance (judge-w1 wave 2): real spine counts fill the
            first-open dead zone with receipts. Renders only before the first
            ask; an outage renders nothing (the glance never apologises — the
            ask path owns error honesty when the user actually asks). */}
        {opening && glance.status === "ready" && glanceLine ? (
          <div className="palGlance" role="note" aria-label="Tonight at a glance">
            <span className="palGlanceLabel">
              Tonight
            </span>
            <p className="palGlanceLine">{glanceLine}</p>
            <p className="palGlanceReceipt">
              {tonightGlanceReceipt(glance.rows)}{" "}
              <Link prefetch={false} className="palGlanceExit" href="/tonight">
                See what&apos;s on.
              </Link>
            </p>
          </div>
        ) : null}
        {opening && glance.status === "empty" ? (
          <div className="palGlance" role="note" aria-label="Tonight at a glance">
            <span className="palGlanceLabel">
              Tonight
            </span>
            <p className="palGlanceLine">
              {GLANCE_QUIET_LINE}{" "}
              <Link prefetch={false} className="palGlanceExit" href={`/map/${DEFAULT_CITY_ID}`}>
                {GLANCE_QUIET_EXIT}
              </Link>
            </p>
            <p className="palGlanceReceipt">
              <Link prefetch={false} className="palGlanceExit" href="/tonight">
                See what&apos;s on.
              </Link>
            </p>
          </div>
        ) : null}

        {/* Cheapest-pint row (judge-w2 polish item 1): same rankNearMe answer
            Near me serves, from the remembered patch. Absent = renders nothing. */}
        {opening && cheapestLine ? (
          <div className="palGlance" role="note" aria-label="Cheapest pint nearby">
            <span className="palGlanceLabel">
              <MapPin size={14} aria-hidden="true" /> Cheapest pint
            </span>
            <p className="palGlanceLine">
              {cheapestLine}{" "}
              <Link prefetch={false} className="palGlanceExit" href="/near">
                See more.
              </Link>
            </p>
            {cheapest?.card.id ? (
              <p className="palGlanceReceipt">
                <Link<string> prefetch={false} className="palGlanceExit" href={venueMapUrl(cheapest.card.id)}>
                  See this pub.
                </Link>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <form
        className="palChatComposer"
        onSubmit={onSubmit}
        data-review={reviewing ? "" : undefined}
        data-keyboard-open={keyboardOpen ? "" : undefined}
        style={{ "--keyboard-inset": `${keyboardInset}px` } as React.CSSProperties}
      >
        <label className="palChatSr" htmlFor={inputId}>
          {hasDraft ? "Your question" : PLAN_FIELD_LABEL}
        </label>
        <PalChatInput
          id={inputId}
          value={query}
          multiline={!!hasDraft}
          disabled={!threadReady}
          canSend={canSend}
          onChange={setQuery}
        />
        {reviewing ? <>
          <Button type="submit" shape="pill" disabled={!canSend} data-primary-action="">Ask</Button>
          <Button type="button" variant="ghost" onClick={() => {
            document.getElementById(inputId)?.focus();
            setHasDraft(false);
            setQuery("");
          }}>Clear</Button>
        </> : <button
          type="submit"
          className="palChatSend pressable"
          data-primary-action=""
          disabled={!canSend}
          aria-label="Ask"
        >
          <ArrowUp size={20} aria-hidden="true" />
        </button>}
      </form>
      </Screen>
    </>
  );
}

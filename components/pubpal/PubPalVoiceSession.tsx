"use client";

// Keep the ElevenLabs runtime behind PalVoiceHost's dynamic import so a cold
// map loads no SDK. The /pal availability gate or a map-chip tap mounts it.
// The root host preserves one call across /pal and /map, using the panel slot
// on /pal and the voice bar on /map.

import type { Route } from "next";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import {
  ConversationProvider,
  useConversationControls,
  useConversationMode,
  useConversationStatus,
} from "@elevenlabs/react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Mic, MicOff, Send } from "lucide-react";

import PalVoiceBar, { useOnMapRef, usePalVoiceEngaged } from "@/components/pubpal/PalVoiceBar";
import PalVoiceMeter, { type PalVoiceMeterMode } from "@/components/pubpal/PalVoiceMeter";
import PalVoiceFace from "@/components/pubpal/PalVoiceFace";
import PalVoiceTranscript from "@/components/pubpal/PalVoiceTranscript";
import PalVoiceCountdown from "@/components/pubpal/PalVoiceCountdown";
import PalVoiceAllowance from "@/components/pubpal/PalVoiceAllowance";
import { playPalVoiceSound } from "@/components/pubpal/palVoiceSounds";
import { usePageLeft } from "@/components/pubpal/usePageLeft";
import { usePalFocusedCard, usePalPickSpeech } from "@/components/pubpal/usePalPickSpeech";
import { usePalMapClientTools } from "@/components/pubpal/usePalMapClientTools";
import { usePalVoiceStartRequest } from "@/components/pubpal/usePalVoiceStartRequest";

import { trackEvent } from "@/lib/analytics";
import type { VoiceEndReason } from "@/lib/analyticsEvents";
import { authedActionFetch } from "@/lib/authedFetch";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import type { PalAnimationState, PubPalAppearance } from "@/lib/pubPal";
import type { PalVoiceOverrides } from "@/lib/palVoiceOverrides";
import { PAL_VOICE_MAX_SESSION_SECONDS } from "@/lib/palVoiceMetering";
import {
  palVoiceAsks,
  palVoiceEndedHint,
  palVoiceEndedWithUsage,
  palVoicePanelStatus,
  palVoiceFaceState,
  palVoiceWrapUpUpdate,
  PAL_VOICE_RESUME_GREETING,
  PAL_VOICE_RESUME_UPDATE_LEAD,
  PAL_VOICE_WRAP_UP_SECONDS,
  type PalVoiceEnded,
  type PalVoiceEndedWhy,
} from "@/lib/palVoiceCall";
import {
  ELEVENLABS_LIBSAMPLERATE_PATH,
  ELEVENLABS_WORKLET_PATHS,
  preloadElevenLabsWorklets,
} from "@/lib/elevenlabsWorkletAssets";
import {
  createPubPalVoiceStartController,
  createPalVoiceMicrophoneHold,
  PAL_MICROPHONE_PERMISSION_ERROR,
  PAL_VOICE_CONNECTION_DELAY,
  PAL_VOICE_LINE_DROPPED_ERROR,
  PAL_VOICE_START_ERROR,
  PAL_VOICE_START_TIMEOUT_ERROR,
  PAL_VOICE_START_TIMEOUT_MS,
  PubPalVoiceStartError,
  palVoiceLineDropped,
  palVoiceProviderEnd,
  requestPalVoiceMicrophone,
  type PalVoiceMicrophoneHold,
} from "@/lib/pubPalVoiceSession";
import {
  appendPalVoiceLine,
  correctPalVoiceLine,
  palAsksForMap,
  palVoiceMapIntent,
  palNextStop,
  palNightStopsFrom,
  palVoiceLine,
  PAL_VOICE_MAP_DELAY_MS,
  PAL_VOICE_MAP_HREF,
  tentativeUserTranscriptFrom,
  type PalVoiceLine,
} from "@/lib/palVoiceTranscript";
import type { PalVoiceSignal } from "@/lib/palVoiceSignal";
import { setPalVoiceReady, type PalVoicePanelProps, type PalVoiceStartChime } from "@/lib/palVoiceHost";
import { releaseVoiceSession, syncVoiceToolTurn } from "@/lib/pubPalVoiceServer";
import { useAuth } from "@/components/auth/authContext";
import { isPlanActiveNow, readOwnedActivePlan } from "@/lib/activePlan";
import { readPlanMemberProjection } from "@/components/plan/usePlanMemberRead";
import type { PalGenome } from "@/lib/palGenome";
import { palMapAskTarget, palPubAskVenue } from "@/lib/palMapAsk";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { loadSlimVenuesForCity } from "@/lib/venuesSlim";
import PalRecommendationMap from "@/components/pal/PalRecommendationMap";
import PalCardPrice from "@/components/pal/PalCardPrice";
import { palCardHasPriceAttribution, type PalCard } from "@/lib/palChat";
import { palVoiceToolAnswer } from "@/lib/palVoiceToolAnswer";
import { applyPalMapCommand, groundPalMapResult, resetPalMap } from "@/lib/palMapCommands";
import PalMemoryConfirmCard, { type PalMemoryCard } from "@/components/pal/PalMemoryConfirmCard";

type VoiceTokenResponse = {
  signedUrl?: string;
  conversationId?: string;
  overrides?: PalVoiceOverrides;
  context?: string | null;
  maxSessionSeconds?: number;
  usedMinutes?: number | null;
  error?: string;
};

type VoiceGrant = Omit<VoiceTokenResponse, "signedUrl"> & { signedUrl: string };

type VoiceSessionAttempt = {
  cancelled: boolean;
  releaseRequired: boolean;
  released: boolean;
  conversationId: string | null;
  sdkSessionStarted: boolean;
  microphone: PalVoiceMicrophoneHold;
  stopStartChime: ReturnType<typeof playPalVoiceSound>;
  connectedAt: number | null;
  capTimer: number | null;
  wrapTimer: number | null;
  startupTimer: number | null;
  /** Set when the call ended in a way the person can carry on from. Its picks stay on the map. */
  ended: PalVoiceEndedWhy | null;
  usedMinutes: number | null;
  requestAbort: AbortController;
  voiceEndReported: boolean;
  voiceEndReason: VoiceEndReason | null;
};

/**
 * Where a typed message goes when no voice session is live: the written Pal
 * thread, with the question already asked through its `?ask=` deep link. The
 * ElevenLabs SDK only takes text inside a running conversation, so the box
 * beside the Start button must not depend on one.
 */
function palWrittenAskHref(value: string): Route {
  return `/pal/chat?${new URLSearchParams({ ask: value }).toString()}`;
}

function palVoiceMeterMode(connecting: boolean, live: boolean, speaking: boolean): PalVoiceMeterMode {
  if (connecting) return "connecting";
  if (!live) return "idle";
  return speaking ? "speaking" : "listening";
}

const silentVolume = (): number => 0;
const silentSpectrum = (): Uint8Array => new Uint8Array(0);

type VoiceTranscript = {
  lines: PalVoiceLine[];
  setLines: Dispatch<SetStateAction<PalVoiceLine[]>>;
};

type VoiceResults = Record<string, { cards: PalCard[]; order: number }>;

type RetainedVoiceState = {
  ended: PalVoiceEnded | null;
  setEnded: Dispatch<SetStateAction<PalVoiceEnded | null>>;
  voiceResults: VoiceResults;
  setVoiceResults: Dispatch<SetStateAction<VoiceResults>>;
  memoryCards: PalMemoryCard[];
  setMemoryCards: Dispatch<SetStateAction<PalMemoryCard[]>>;
  toolRequestOrder: RefObject<number>;
  groundedOrder: RefObject<number>;
};

function VoiceControls({ panel, onStateChange, resetPendingSession, text, setText, error, setError, palName, transcript, retained, signal, appearance, genome, onMemoryChange }: {
  /** The /pal panel's slot. With none, the call draws as the voice bar. */
  panel: HTMLElement | null;
  onStateChange?: (state: PalAnimationState) => void;
  resetPendingSession: (error: string | null) => void;
  text: string;
  setText: (text: string) => void;
  error: string | null;
  setError: (error: string | null) => void;
  palName: string;
  transcript: VoiceTranscript;
  retained: RetainedVoiceState;
  signal?: PalVoiceSignal;
  appearance?: PubPalAppearance;
  genome?: PalGenome;
  onMemoryChange?: () => void;
}) {
  const { getCurrentUserId, accountRevision } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const onMapRef = useOnMapRef();
  const {
    startSession,
    endSession,
    sendUserMessage,
    sendContextualUpdate,
    getInputVolume = silentVolume,
    getOutputByteFrequencyData = silentSpectrum,
  } = useConversationControls();
  const { status } = useConversationStatus();
  const { isListening, isSpeaking } = useConversationMode();
  const { lines, setLines } = transcript;
  const { ended, setEnded, voiceResults, setVoiceResults, memoryCards, setMemoryCards, toolRequestOrder, groundedOrder } = retained;
  const [hearing, setHearing] = useState(false);
  const [tentative, setTentative] = useState("");
  const [awaitingPal, setAwaitingPal] = useState(false);
  const { voiceCards, recommendationCards } = useMemo(() => {
    const cards = [...new Map(Object.values(voiceResults).flatMap((result) => result.cards)
      .map((card) => [`${card.key}:${card.venueId}`, card])).values()];
    return { voiceCards: cards, recommendationCards: voiceResults.search_venues?.cards ?? cards };
  }, [voiceResults]);
  const pickSpeech = usePalPickSpeech();
  const focusedPick = usePalFocusedCard(recommendationCards);
  const currentToolCalls = useRef(new Map<string, { id: string; order: number }>());
  const lastUserEvent = useRef(0);
  const [mapPending, setMapPending] = useState(false);
  const [mapLabel, setMapLabel] = useState("Opening the map");
  const mapTimerRef = useRef<number | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [startupStopped, setStartupStopped] = useState(false);
  const [usingFallbackVoice, setUsingFallbackVoice] = useState(false);
  const [callEndsAt, setCallEndsAt] = useState<number | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const disposedRef = useRef(false);
  const activeAttemptRef = useRef<VoiceSessionAttempt | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const [startController] = useState(createPubPalVoiceStartController);

  const liveRef = useRef(false);
  useEffect(() => {
    liveRef.current = status === "connected";
  }, [status]);

  // A later user line, "Stay here", or a pathname or query change cancels
  // pending navigation. A late plan read cannot replace the person's choice.
  const nextStopRequestRef = useRef(0);
  const stayHere = useCallback((): void => {
    nextStopRequestRef.current += 1;
    if (mapTimerRef.current !== null) window.clearTimeout(mapTimerRef.current);
    mapTimerRef.current = null;
    setMapPending(false);
  }, []);

  // The person asked for the map in their own words. The call lives in the
  // shell (PalVoiceHost), so it carries on as the voice bar on /map.
  // `stillWanted` lets a newer request retire this one before the map opens.
  const openMap = useCallback((href: string = PAL_VOICE_MAP_HREF, label = "Opening the map", stillWanted?: () => boolean): void => {
    if (mapTimerRef.current !== null) window.clearTimeout(mapTimerRef.current);
    setMapLabel(label);
    setMapPending(true);
    // The cue belongs to a live voice chat; a typed ask with no session is silent.
    if (liveRef.current) playPalVoiceSound("map");
    mapTimerRef.current = window.setTimeout(() => {
      mapTimerRef.current = null;
      setMapPending(false);
      if (stillWanted && !stillWanted()) return;
      router.push(href as Route);
    }, PAL_VOICE_MAP_DELAY_MS);
  }, [router]);
  const openMapRef = useRef(openMap);
  const showMap = useCallback((): boolean => {
    // Already on the map: the call is in view, so nothing more opens.
    if (onMapRef.current) {
      stayHere();
      return true;
    }
    openMap();
    return false;
  }, [onMapRef, stayHere, openMap]);
  const showMapRef = useRef(showMap);
  useEffect(() => {
    openMapRef.current = openMap;
    showMapRef.current = showMap;
  }, [openMap, showMap]);
  usePalMapClientTools({
    openMap,
    onMap: () => onMapRef.current,
    mapOpening: () => mapTimerRef.current !== null,
    // A tool call also gives way to anything the person did since it began:
    // a new line, a pub they picked, or a page they moved to (stayHere).
    callLive: () => {
      const attempt = activeAttemptRef.current;
      const navigation = nextStopRequestRef.current;
      return attempt ? () => ownsAttempt(attempt) && nextStopRequestRef.current === navigation : null;
    },
  });

  // "Next stop" during a planned night that is on: the map opens on the stop
  // after the one the person reached (their own Night Mode cursor). With no
  // night on it is an ordinary question for the Pal, so it answers false.
  const nightIsOn = useCallback((): boolean => isPlanActiveNow(readOwnedActivePlan(getCurrentUserId()), Date.now()), [getCurrentUserId]);
  const openNextStop = useCallback(async (): Promise<void> => {
    const plan = readOwnedActivePlan(getCurrentUserId());
    if (!plan) return;
    const request = ++nextStopRequestRef.current;
    const body = await readPlanMemberProjection(plan.id);
    if (disposedRef.current || request !== nextStopRequestRef.current) return;
    // The cursor may have moved while the read was out: go from where the
    // person is now, and only while the same night is still on.
    const current = readOwnedActivePlan(getCurrentUserId());
    if (!current || current.id !== plan.id || !isPlanActiveNow(current, Date.now())) return;
    const next = palNextStop(palNightStopsFrom(body), current.stopIndex);
    if (next) openMapRef.current(next.href, `Opening ${next.venueName}, your next stop`);
    else openMapRef.current();
  }, [getCurrentUserId]);
  const nightIsOnRef = useRef(nightIsOn);
  const openNextStopRef = useRef(openNextStop);
  useEffect(() => {
    openNextStopRef.current = openNextStop;
  }, [openNextStop]);
  // "Take me there" or "where is The Lamb?": one pub, named by the Pal's own
  // newest line or by the person (lib/palMapAsk.ts). True when the map opens.
  const palLinesRef = useRef<string[]>([]);
  useEffect(() => {
    palLinesRef.current = lines.filter((line) => line.speaker === "pal").map((line) => line.text);
  }, [lines]);
  const openPub = useCallback(async (text: string): Promise<boolean> => {
    const request = ++nextStopRequestRef.current;
    const venue = await palPubAskVenue(text, {
      lastVenue: null,
      palLines: palLinesRef.current,
      loadVenues: () => loadSlimVenuesForCity(DEFAULT_CITY_ID),
    });
    if (disposedRef.current || request !== nextStopRequestRef.current) return true;
    if (venue) openMapRef.current(venueMapUrl(venue.id), `Opening ${venue.name}`);
    else if (palMapAskTarget(text)?.kind === "last" && palAsksForMap(text)) openMapRef.current();
    else return false;
    return true;
  }, []);
  const openPubRef = useRef(openPub);
  useLayoutEffect(() => stayHere, [pathname, search, stayHere]);

  useEffect(() => {
    if (status === "connected" && !isSpeaking) return;
    queueMicrotask(() => {
      if (isSpeaking) setAwaitingPal(false);
      if (status !== "connected") {
        setHearing(false);
        setTentative("");
        setAwaitingPal(false);
      }
    });
  }, [isSpeaking, status]);

  const ownsAttempt = useCallback((attempt: VoiceSessionAttempt): boolean => (
    activeAttemptRef.current === attempt &&
    !attempt.cancelled &&
    !disposedRef.current
  ), []);

  const clearCapTimer = useCallback((attempt: VoiceSessionAttempt): void => {
    if (attempt.capTimer !== null) {
      window.clearTimeout(attempt.capTimer);
      attempt.capTimer = null;
    }
    if (attempt.wrapTimer !== null) {
      window.clearTimeout(attempt.wrapTimer);
      attempt.wrapTimer = null;
    }
    setCallEndsAt(null);
  }, []);

  // Read before finalizeSession clears `connectedAt`.
  const markEnded = useCallback((attempt: VoiceSessionAttempt, why: PalVoiceEndedWhy): void => {
    if (attempt.connectedAt === null) return;
    attempt.ended = why;
    setEnded(palVoiceEndedWithUsage({ why, minutesLeft: null }, attempt.usedMinutes));
  }, [setEnded]);

  const clearStartupTimer = useCallback((attempt: VoiceSessionAttempt): void => {
    if (attempt.startupTimer !== null) {
      window.clearTimeout(attempt.startupTimer);
      attempt.startupTimer = null;
    }
  }, []);

  const finalizeSession = useCallback(async (attempt: VoiceSessionAttempt) => {
    if (activeAttemptRef.current === attempt) {
      setSessionActive(false);
      if (attempt.ended === null) resetPalMap();
      currentToolCalls.current.clear();
      // A map the call was still opening stays closed once the call ends.
      stayHere();
    }
    clearStartupTimer(attempt);
    attempt.stopStartChime?.();
    attempt.requestAbort.abort();
    attempt.microphone.release();
    if (attempt.connectedAt !== null && !attempt.voiceEndReported) {
      attempt.voiceEndReported = true;
      trackEvent("voice_ended", { reason: attempt.voiceEndReason ?? "disconnect" });
    }
    if (attempt.released) return;
    clearCapTimer(attempt);
    attempt.connectedAt = null;
    if (!attempt.releaseRequired) return;
    attempt.released = true;
    void releaseVoiceSession(attempt.conversationId);
  }, [clearCapTimer, clearStartupTimer, stayHere]);

  useEffect(() => {
    disposedRef.current = false;
    preloadElevenLabsWorklets();
    return () => {
      disposedRef.current = true;
      const attempt = activeAttemptRef.current;
      if (!attempt) {
        startController.cancel();
        return;
      }
      attempt.cancelled = true;
      attempt.voiceEndReason ??= "user";
      if (attempt.sdkSessionStarted) {
        attempt.sdkSessionStarted = false;
        endSession();
      }
      startController.cancel();
      void finalizeSession(attempt);
    };
  }, [endSession, finalizeSession, startController]);

  useEffect(() => {
    if (status !== "connected") onStateChange?.("idle");
    else if (isSpeaking) onStateChange?.("speaking");
    else if (isListening) onStateChange?.("listening");
  }, [isListening, isSpeaking, onStateChange, status]);

  const stop = useCallback(async (attempt: VoiceSessionAttempt, reason: VoiceEndReason = "user") => {
    attempt.voiceEndReason ??= reason;
    if (!ownsAttempt(attempt)) return;
    const wasCurrent = activeAttemptRef.current === attempt;
    const resetSdk = attempt.sdkSessionStarted && attempt.connectedAt === null;
    if (attempt.connectedAt !== null) playPalVoiceSound("end");
    attempt.cancelled = true;
    startController.cancel();
    setIsStarting(false);
    setStartupStopped(true);
    if (attempt.sdkSessionStarted) {
      attempt.sdkSessionStarted = false;
      endSession();
    }
    await finalizeSession(attempt);
    if (wasCurrent && activeAttemptRef.current === attempt && !disposedRef.current) {
      onStateChange?.("idle");
      if (resetSdk) {
        resetPendingSession(reason === "error" ? PAL_VOICE_START_TIMEOUT_ERROR : null);
      }
    }
  }, [endSession, finalizeSession, onStateChange, ownsAttempt, resetPendingSession, startController]);

  const stopCurrentAttempt = useCallback((): void => {
    const attempt = activeAttemptRef.current;
    if (attempt) void stop(attempt);
  }, [stop]);

  // See docs/PUB_PAL_SETUP.md#voice-interruptions for leaving during SDK startup.
  usePageLeft(useCallback((): void => {
    const attempt = activeAttemptRef.current;
    if (!attempt || !ownsAttempt(attempt)) return;
    markEnded(attempt, "away");
    void stop(attempt, "background");
  }, [markEnded, ownsAttempt, stop]));

  // Carry on keeps the picks and cards, greets briefly and tells the new call
  // what the person asked before. Start voice chat begins clean.
  const start = async (chime?: PalVoiceStartChime, resume = false) => {
    if (disposedRef.current || startController.isStarting()) {
      chime?.stop?.();
      return;
    }
    const stopStartChime = chime ? chime.stop : playPalVoiceSound("start");
    if (!resume) {
      setEnded(null);
      resetPalMap();
      setVoiceResults({});
      setMemoryCards([]);
    }
    currentToolCalls.current.clear();
    lastUserEvent.current = 0;
    const asks = palVoiceAsks(lines);
    const resumeUpdate = resume && asks.length > 0
      ? import("@/lib/palSessionSummary").then(
        ({ palSessionAsksSummaryTurn }) => palSessionAsksSummaryTurn(asks).map((turn) => `${PAL_VOICE_RESUME_UPDATE_LEAD} ${turn}`)[0] ?? null,
        () => null,
      )
      : null;
    const attempt: VoiceSessionAttempt = {
      cancelled: false,
      releaseRequired: false,
      released: false,
      conversationId: null,
      sdkSessionStarted: false,
      microphone: createPalVoiceMicrophoneHold(),
      stopStartChime,
      connectedAt: null,
      capTimer: null,
      wrapTimer: null,
      startupTimer: null,
      ended: resume ? ended?.why ?? null : null,
      usedMinutes: null,
      requestAbort: new AbortController(),
      voiceEndReported: false,
      voiceEndReason: null,
    };
    activeAttemptRef.current = attempt;
    setError(null);
    setUsingFallbackVoice(false);
    setStartupStopped(false);
    setIsStarting(true);
    onStateChange?.("noticing");
    attempt.startupTimer = window.setTimeout(() => {
      if (!ownsAttempt(attempt)) return;
      void stop(attempt, "error").then(() => {
        if (activeAttemptRef.current !== attempt || disposedRef.current) return;
        setError(PAL_VOICE_START_TIMEOUT_ERROR);
        onStateChange?.("error");
      });
    }, PAL_VOICE_START_TIMEOUT_MS);
    const started = await startController.start<VoiceGrant>({
      requestMicrophone: async () => {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new PubPalVoiceStartError("Can't reach your microphone. Type instead.");
        }
        return requestPalVoiceMicrophone({ audio: true });
      },
      issueGrant: async () => {
        const response = await authedActionFetch("/api/pub-pal/voice-token", {
          method: "POST",
          signal: attempt.requestAbort.signal,
        }, { requiresIdentity: true });
        if (response.ok) attempt.releaseRequired = true;
        const body = await response.json() as VoiceTokenResponse;
        if (response.ok && body.conversationId) attempt.conversationId = body.conversationId;
        if (!response.ok || !body.signedUrl) {
          throw new PubPalVoiceStartError(
            errorMessageFrom(body, "Voice isn't available. Type instead."),
          );
        }
        attempt.usedMinutes = body.usedMinutes ?? null;
        if (activeAttemptRef.current === attempt && !disposedRef.current) {
          setEnded((current) => palVoiceEndedWithUsage(current, attempt.usedMinutes));
        }
        return { ...body, signedUrl: body.signedUrl };
      },
      connect: async (grant) => {
        if (!ownsAttempt(attempt)) {
          void finalizeSession(attempt);
          return;
        }
        // The summary settles before the microphone hold is taken, so a stalled
        // chunk that ends in a timeout or a cancel leaves no hold behind.
        const resumeContext = await resumeUpdate;
        if (!ownsAttempt(attempt)) {
          void finalizeSession(attempt);
          return;
        }
        await attempt.microphone.begin();
        if (!ownsAttempt(attempt)) {
          attempt.microphone.reportStartupFinished();
          void finalizeSession(attempt);
          return;
        }
        const maxSessionSeconds = grant.maxSessionSeconds ?? PAL_VOICE_MAX_SESSION_SECONDS;
        const overrides = grant.overrides;
        setUsingFallbackVoice(overrides?.pickedVoiceMissing === true);
        if (grant.conversationId) conversationIdRef.current = grant.conversationId;
        attempt.stopStartChime?.();
        attempt.sdkSessionStarted = true;
        startSession({
          signedUrl: grant.signedUrl,
          connectionType: "websocket",
          // The SDK holds a screen wake lock from start until the session ends.
          useWakeLock: true,
          connectionDelay: PAL_VOICE_CONNECTION_DELAY,
          // Physical iOS routing still needs device verification. See docs/PUB_PAL_SETUP.md#voice-audio-cues-and-routing.
          preferHeadphonesForIosDevices: true,
          workletPaths: ELEVENLABS_WORKLET_PATHS,
          libsampleratePath: ELEVENLABS_LIBSAMPLERATE_PATH,
          onStatusChange: ({ status: next }) => {
            if (next !== "connected" && next !== "disconnected") return;
            attempt.microphone.reportStartupFinished();
          },
          onMessage: ({ role, message, event_id }) => {
            if (!ownsAttempt(attempt)) return;
            const content = message.trim();
            if (!content) return;
            if (role !== "user") {
              setLines((current) => appendPalVoiceLine(current, palVoiceLine("pal", content)));
              setAwaitingPal(false);
              return;
            }
            if (typeof event_id === "number" && event_id < lastUserEvent.current) return;
            setLines((current) => appendPalVoiceLine(current, palVoiceLine("you", content)));
            if (typeof event_id === "number") lastUserEvent.current = event_id;
            pickSpeech.stop();
            setTentative("");
            setAwaitingPal(true);
            nextStopRequestRef.current += 1;
            const intent = palVoiceMapIntent(content, nightIsOnRef.current());
            const retainedMap = intent === "map" && showMapRef.current();
            currentToolCalls.current.clear();
            if (retainedMap) setAwaitingPal(false);
            if (intent === "next-stop") void openNextStopRef.current();
            else if (intent === "pub") void openPubRef.current(content);
            const conversationId = conversationIdRef.current;
            if (!conversationId) return;
            void syncVoiceToolTurn({
              conversationId,
              threadTurn: { role: "user", content },
            });
          },
          onAgentResponseCorrection: ({ original_agent_response, corrected_agent_response }) => {
            if (!ownsAttempt(attempt)) return;
            setLines((current) =>
              correctPalVoiceLine(current, original_agent_response, corrected_agent_response),
            );
          },
          onDebug: (event: unknown) => {
            if (!ownsAttempt(attempt)) return;
            const heard = tentativeUserTranscriptFrom(event);
            if (heard !== null) setTentative(heard);
          },
          onAudioAlignmentPlayback: (event) => {
            if (ownsAttempt(attempt)) pickSpeech.play(event);
          },
          onInterruption: () => {
            if (ownsAttempt(attempt)) pickSpeech.stop();
          },
          onAgentToolRequest: (event) => {
            if (!ownsAttempt(attempt) || event.event_id < lastUserEvent.current) return;
            currentToolCalls.current.set(event.tool_name, { id: event.tool_call_id, order: ++toolRequestOrder.current });
          },
          onAgentToolResponse: (event) => {
            const request = currentToolCalls.current.get(event.tool_name);
            if (!ownsAttempt(attempt) || event.event_id < lastUserEvent.current
              || request?.id !== event.tool_call_id) return;
            const receivedAt = performance.now();
            const answer = palVoiceToolAnswer(event);
            if (answer) {
              const resultKey = answer.tool === "cheapest_pint_near" ? "search_venues" : answer.tool;
              if (resultKey === "search_venues" && request.order > groundedOrder.current) {
                // Pins come from this grounded result only (lib/palMapCommands.ts).
                groundedOrder.current = request.order;
                performance.mark("pubmax:pal-picks-grounded", { startTime: receivedAt });
                groundPalMapResult(answer.cards.map((card) => card.venueId));
                applyPalMapCommand({ kind: "showPicks", picks: answer.picks });
              }
              if (event.tool_name !== "propose_memory") setVoiceResults((current) =>
                (current[resultKey]?.order ?? -1) > request.order ? current : {
                  ...current,
                  [resultKey]: { cards: answer.cards, order: request.order },
                });
              const proposals = answer.proposals.filter((proposal): proposal is PalMemoryCard => proposal.kind === "remember_memory");
              if (proposals.length) setMemoryCards((current) => [...current, ...proposals.filter((proposal) => !current.some((prior) => prior.id === proposal.id))].slice(-3));
            }
          },
          overrides: overrides || resumeContext
            ? {
                agent: {
                  firstMessage: resumeContext ? PAL_VOICE_RESUME_GREETING : overrides?.firstMessage,
                },
                ...(overrides?.voiceId
                  ? { tts: { voiceId: overrides.voiceId } }
                  : {}),
              }
            : undefined,
          onConnect: () => {
            if (!ownsAttempt(attempt)) return;
            setSessionActive(true);
            attempt.ended = null;
            setEnded(null);
            const boundId = conversationIdRef.current;
            if (boundId) void syncVoiceToolTurn({ conversationId: boundId });
            clearStartupTimer(attempt);
            startController.settle();
            setIsStarting(false);
            // The session is live. This is reported on CONNECT and not on the
            // tap, because a grant that was refused, a microphone that was
            // denied, and a socket that never opened are all sessions that
            // never started. `connectedAt` is null until here, so it is also
            // the latch: a reconnect on the same attempt reports once.
            if (attempt.connectedAt === null) trackEvent("voice_started");
            if (attempt.connectedAt === null && grant.context) sendContextualUpdate?.(grant.context);
            if (attempt.connectedAt === null && resumeContext) sendContextualUpdate?.(resumeContext);
            attempt.connectedAt = Date.now();
            const endsAt = attempt.connectedAt + maxSessionSeconds * 1000;
            clearCapTimer(attempt);
            attempt.capTimer = window.setTimeout(() => {
              markEnded(attempt, "cap");
              void stop(attempt, "cap");
            }, maxSessionSeconds * 1000);
            attempt.wrapTimer = window.setTimeout(() => {
              if (!ownsAttempt(attempt)) return;
              sendContextualUpdate?.(palVoiceWrapUpUpdate(endsAt, Date.now()));
              setCallEndsAt(endsAt);
            }, Math.max(0, maxSessionSeconds - PAL_VOICE_WRAP_UP_SECONDS) * 1000);
          },
          onDisconnect: (details?: unknown) => {
            attempt.voiceEndReason ??= "disconnect";
            if (!ownsAttempt(attempt)) return;
            const wasLive = attempt.connectedAt !== null;
            const providerEnd = wasLive ? palVoiceProviderEnd(details) : null;
            if (providerEnd) markEnded(attempt, providerEnd);
            if (wasLive) playPalVoiceSound("end");
            conversationIdRef.current = null;
            startController.settle();
            setIsStarting(false);
            setStartupStopped(true);
            attempt.cancelled = true;
            attempt.sdkSessionStarted = false;
            // A line that dropped mid-call says so, instead of going quiet
            // while the person is still talking.
            if (wasLive && palVoiceLineDropped(details)) {
              setError(PAL_VOICE_LINE_DROPPED_ERROR);
              onStateChange?.("error");
            }
            void finalizeSession(attempt);
          },
          onError: (message) => {
            attempt.voiceEndReason ??= "error";
            if (!ownsAttempt(attempt)) return;
            startController.settle();
            setIsStarting(false);
            setStartupStopped(true);
            attempt.cancelled = true;
            if (attempt.sdkSessionStarted) {
              attempt.sdkSessionStarted = false;
              endSession();
            }
            const detail = typeof message === "string" ? message.trim() : "";
            setError(detail || PAL_VOICE_START_ERROR);
            onStateChange?.("error");
            void finalizeSession(attempt);
          },
        });
      },
      onFailure: (message) => {
        void finalizeSession(attempt);
        if (!ownsAttempt(attempt)) return;
        attempt.cancelled = true;
        setIsStarting(false);
        setStartupStopped(true);
        setError(message);
        onStateChange?.(
          message === PAL_MICROPHONE_PERMISSION_ERROR ? "idle" : "error",
        );
      },
      onCancelled: () => {
        void finalizeSession(attempt);
      },
    });
    if (!started && !startController.isStarting() && !disposedRef.current) {
      setIsStarting(false);
    }
  };

  const voiceConnecting = isStarting || (status === "connecting" && !startupStopped);

  const send = () => {
    const value = text.trim();
    if (!value || voiceConnecting) return;
    // A newer line from the person retires a "next stop" read still on its way.
    nextStopRequestRef.current += 1;
    currentToolCalls.current.clear();
    const intent = palVoiceMapIntent(value, nightIsOn());
    if (intent === "pub") {
      // One pub: opened when it can be named, else the line goes to the Pal.
      setText("");
      void openPub(value).then((opened) => {
        if (opened) setLines((current) => appendPalVoiceLine(current, palVoiceLine("you", value, "typed")));
        else sendToPal(value);
      });
      return;
    }
    if (intent) {
      setLines((current) => appendPalVoiceLine(current, palVoiceLine("you", value, "typed")));
      setText("");
      if (intent === "next-stop") void openNextStop();
      else showMap();
      return;
    }
    sendToPal(value);
  };

  const sendToPal = (value: string) => {
    if (status !== "connected") {
      // No live conversation: sendUserMessage would throw and the Pal would
      // sit on "thinking" forever. Ask the written Pal instead.
      setText("");
      router.push(palWrittenAskHref(value));
      return;
    }
    onStateChange?.("thinking");
    lastUserEvent.current += 1;
    setLines((current) => appendPalVoiceLine(current, palVoiceLine("you", value, "typed")));
    setAwaitingPal(true);
    sendUserMessage(value);
    const conversationId = conversationIdRef.current;
    if (conversationId) {
      void syncVoiceToolTurn({
        conversationId,
        threadTurn: { role: "user", content: value },
      });
    }
    setText("");
  };

  const live = status === "connected";
  const meterMode = palVoiceMeterMode(voiceConnecting, live, isSpeaking);
  const faceState = palVoiceFaceState(voiceConnecting, live, isSpeaking, awaitingPal);

  // The portrait beside the panel reads the same levels the meter does.
  useEffect(() => {
    if (!signal) return;
    signal.attach({ mode: meterMode, getInputVolume, getOutputByteFrequencyData });
    return () => signal.attach(null);
  }, [getInputVolume, getOutputByteFrequencyData, meterMode, signal]);

  // The SDK clears its live status before teardown delivers onDisconnect.
  usePalVoiceEngaged([voiceConnecting, sessionActive, ended !== null, error !== null]);
  usePalVoiceStartRequest(start, getCurrentUserId());
  const ownerId = getCurrentUserId();
  const endedHint = palVoiceEndedHint(ended, !live && !voiceConnecting);

  if (!panel) {
    return (
      <PalVoiceBar palName={palName} appearance={appearance} genome={genome} lines={lines}
        pick={focusedPick} error={error} live={live} speaking={isSpeaking} starting={voiceConnecting} ended={ended} callEndsAt={callEndsAt}
        onEnd={stopCurrentAttempt} onCarryOn={() => { void start(undefined, true); }}
        onClose={() => { setEnded(null); setError(null); }} />
    );
  }

  return createPortal(
    <div className="palVoice" data-mode={meterMode}>
      <div className="palVoiceHead">
        {appearance ? <PalVoiceFace appearance={appearance} signal={signal} state={faceState} genome={genome} /> : null}
        <div className="palVoiceStatus" role="status">
          <i className={live ? "isLive" : ""} />
          {palVoicePanelStatus({ starting: isStarting, live, speaking: isSpeaking, ended, palName })}
          <PalVoiceCountdown live={live} endsAt={callEndsAt} />
        </div>
        <PalVoiceMeter
          mode={meterMode}
          getInputVolume={getInputVolume}
          getOutputByteFrequencyData={getOutputByteFrequencyData}
          onVoiceActivity={setHearing}
        />
      </div>
      <PalVoiceTranscript
        lines={lines}
        palName={palName}
        hearing={hearing && !isSpeaking}
        tentative={isSpeaking ? "" : tentative}
        thinking={awaitingPal && live && !isSpeaking}
        live={live}
        mapPending={mapPending}
        mapLabel={mapLabel}
        onStayHere={stayHere}
      />
      {voiceCards.some((card) => card.venueId) ? (
        <div className="palVoiceResults">
          <PalRecommendationMap cards={recommendationCards} />
          <ul aria-label="Pubs from the voice answer">
            {voiceCards.filter((card) => card.venueId).map((card) => (
              <li key={card.key}>
                <Link href={venueMapUrl(card.venueId)} prefetch={false}>{card.title}</Link>{" "}
                <PalCardPrice card={card} />{" "}
                {palCardHasPriceAttribution(card) ? null : card.provenance.url ? <a href={card.provenance.url} target="_blank" rel="noreferrer noopener">{card.provenance.label}</a> : <span>{card.provenance.label}</span>}
                {[card.menuEvidence?.caloriesProvenance, card.menuEvidence?.dietaryProvenance].map((field, index) => field ? (
                  <a key={index} href={field.sourceUrl} target="_blank" rel="noreferrer noopener">
                    {index === 0 ? "Calorie source" : "Dietary source"}: {field.source}
                  </a>
                ) : null)}
                {card.note ? <p>{card.note}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {memoryCards.length ? <section aria-label="Memory suggestions" className="palVoiceMemoryCards">
        {memoryCards.map((proposal) => <PalMemoryConfirmCard key={proposal.id} proposal={proposal}
          onDismiss={() => setMemoryCards((current) => current.filter((card) => card.id !== proposal.id))}
          onConfirmed={(value) => {
            onMemoryChange?.();
            if (liveRef.current) sendContextualUpdate?.(`The person confirmed the app's memory card: ${value}. The app completed the requested memory change.`);
          }} />)}
        <p className="palChatProposalNote">A saved memory goes with each Pub Pal chat to ElevenLabs, which answers it. You can delete it on your Pal page.</p>
      </section> : null}
      <div className="palVoiceActions">
        {status === "connected" ? (
          <button type="button" onClick={stopCurrentAttempt}>
            <MicOff size={16} /> End
          </button>
        ) : (
          <button
            type="button"
            disabled={isStarting}
            aria-busy={isStarting}
            onClick={() => { void start(undefined, ended !== null); }}
          >
            <Mic size={16} /> {isStarting ? "Starting" : ended ? "Carry on" : "Start voice chat"}
          </button>
        )}
        {voiceConnecting && (
          <button type="button" aria-label="Cancel voice startup" onClick={stopCurrentAttempt}>
            Cancel
          </button>
        )}
        {(voiceConnecting || error) && (
          <Link className="palVoiceWriteLink" href={text.trim() ? palWrittenAskHref(text.trim()) : "/pal/chat"} prefetch={false} onNavigate={stopCurrentAttempt}>
            <Send size={16} aria-hidden="true" /> Ask in writing
          </Link>
        )}
        <label>
          <span className="srOnly">Message your Pub Pal</span>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") send(); }}
            maxLength={500}
            placeholder="Or type the night you want…"
          />
          <button
            type="button"
            onClick={send}
            disabled={voiceConnecting}
            aria-label="Send message"
          >
            <Send size={16} />
          </button>
        </label>
      </div>
      {voiceConnecting && <p className="palVoiceHint">Connecting voice…</p>}
      {endedHint && <p className="palVoiceHint">{endedHint}</p>}
      {!endedHint && !live && !voiceConnecting && ownerId && (
        <PalVoiceAllowance key={`${ownerId}:${accountRevision}`} />
      )}
      {usingFallbackVoice && (voiceConnecting || status === "connected") && (
        <p className="palVoiceHint" role="status">Your chosen voice isn&apos;t available. Using your Pal&apos;s default voice.</p>
      )}
      {error && <p className="palVoiceError" role="alert">{error}</p>}
      <p className="palVoicePrivacy">
        No audio or transcript becomes a memory. The Pal can suggest facts, and you approve each one.
      </p>
    </div>,
    panel,
  );
}

/** The writing draft outlives a provider whose pending startup was cancelled. */
export default function PubPalVoiceSession({
  panel,
  onStateChange,
  palName = "Pal",
  signal,
  appearance,
  genome,
  onMemoryChange,
}: PalVoicePanelProps & { panel: HTMLElement | null }) {
  const [sdkGeneration, setSdkGeneration] = useState(0);
  // The transcript outlives an SDK reset and a session that ended, so the
  // person can read back what was said. It lives in this tab only.
  const [lines, setLines] = useState<PalVoiceLine[]>([]);
  const [ended, setEnded] = useState<PalVoiceEnded | null>(null);
  const [voiceResults, setVoiceResults] = useState<VoiceResults>({});
  const [memoryCards, setMemoryCards] = useState<PalMemoryCard[]>([]);
  const toolRequestOrder = useRef(0);
  const groundedOrder = useRef(0);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const resetPendingSession = useCallback((nextError: string | null) => {
    setError(nextError);
    setSdkGeneration((generation) => generation + 1);
    if (nextError) onStateChange?.("error");
  }, [onStateChange]);
  useEffect(() => {
    setPalVoiceReady(true);
    return () => setPalVoiceReady(false);
  }, []);
  useEffect(() => () => resetPalMap(), []);
  return (
    <ConversationProvider key={sdkGeneration}>
      <VoiceControls
        panel={panel}
        onStateChange={onStateChange}
        resetPendingSession={resetPendingSession}
        text={text}
        setText={setText}
        error={error}
        setError={setError}
        palName={palName}
        transcript={{ lines, setLines }}
        retained={{ ended, setEnded, voiceResults, setVoiceResults, memoryCards, setMemoryCards, toolRequestOrder, groundedOrder }}
        signal={signal}
        appearance={appearance}
        genome={genome}
        onMemoryChange={onMemoryChange}
      />
    </ConversationProvider>
  );
}

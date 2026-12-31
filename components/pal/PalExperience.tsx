"use client";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { useClientReady } from "@/lib/useClientReady";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import {
  Download,
  Eye,
  EyeOff,
  MapPinned,
  ShieldCheck,
  Shirt,
  Trash2,
  UsersRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { authedActionFetch } from "@/lib/authedFetch";
import { accountBoundFetch, captureAccountAuth } from "@/lib/accountBoundFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import {
  DEFAULT_PAL_DRAFT,
  anonymousPalDraftOwner,
  clearPalOnboardingDraft,
  migrateLegacyPalOnboardingDraft,
  palTasteAllowed,
  readPalOnboardingDraft,
  subscribePalOnboardingDraft,
  writePalOnboardingDraft,
  type PalAnimationState,
  type PalOnboardingPrivacy,
  type PubPal,
  type PubPalAppearance,
  type PubPalDraft,
  type PubPalMemory,
} from "@/lib/pubPal";
import PalPortrait from "./PalPortrait";
import PalHomeAsk from "./PalHomeAsk";
import PalOnboardingScreen, { PAL_FIRST_STEP, PAL_SETUP_STEPS } from "./PalOnboardingScreen";
import PalMeetingAsk from "./PalMeetingAsk";
import PalNightQuestion from "./PalNightQuestion";
import PalSignInGate from "./PalSignInGate";
import SiteNav from "@/components/nav/SiteNav";
import PalQuestStamps from "./PalQuestStamps";
import PalYear from "./PalYear";
import PalPrint from "./PalPrint";
import { useYearDoor } from "./useYearDoor";
import { palGenomeFor } from "@/lib/palGenome";
import { pubPalMascotModelSrc } from "@/lib/pubPalMascot";
import { createPalVoiceSignal } from "@/lib/palVoiceSignal";
import PubPalVoice from "@/components/pubpal/PubPalVoice";
import { revokePalVoiceCall } from "@/lib/palVoiceHost";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import { setActivePlanPalContext } from "@/lib/activePlan";
import { readFirstRunCompanion } from "@/lib/firstRunTour";
import { announceLocalPalChange, LOCAL_PAL_KEY, readLocalPal } from "@/lib/localPal";
import { safeLocalStorage } from "@/lib/safeStorage";
import { useStepHistory } from "@/lib/useStepHistory";

const PalLookEditor = dynamic(() => import("./PalLookEditor"));

// How long the wake-up stretch plays after the person unmutes their Pal.
const PAL_WAKE_MS = 1_400;
const PRIVACY_KEY = "pubmax_pub_pal_privacy_v1";

type PrivacyState = PalOnboardingPrivacy;

const DEFAULT_PRIVACY: PrivacyState = {
  proposeMemories: true,
  visible: true,
  muted: false,
};

const palStateSpeech: Record<PalAnimationState, string> = {
  idle: "Ready when you are. I'll never change anything without showing you first.",
  noticing: "I hear you. Give me a second.",
  listening: "I'm listening. Nothing from this chat becomes a memory.",
  thinking: "Checking what's on record.",
  speaking: "Here's what I found. You choose what happens next.",
  celebrating: "Saved. Nice one.",
  sleeping: "I'm on mute. Tap Muted below when you want me back.",
  waking: "Awake. I'll speak when you ask.",
  error: "That failed. Text chat still works, and nothing was saved.",
};

// The stored Pal is a cached copy. A full or blocked localStorage costs that
// copy and nothing else: a write that throws must never drop the server's Pal,
// roll back a saved setting or leave a control lock held.
function writeStored(key: string, value: unknown): void {
  try {
    safeLocalStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    // The cache is a convenience; the server holds the truth.
  }
  if (key === LOCAL_PAL_KEY) announceLocalPalChange();
}

function removeStored(key: string): void {
  try {
    safeLocalStorage()?.removeItem(key);
  } catch {
    // As above.
  }
  if (key === LOCAL_PAL_KEY) announceLocalPalChange();
}

function readStored(key: string): string | null {
  try {
    return safeLocalStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function readStoredPal(ownerId: string | null): PubPal | null {
  const value = readLocalPal(ownerId);
  return value ? { ...value, proposalPreferences: value.proposalPreferences ?? { memories: true, routes: true } } : null;
}

/** The taste-read opt-out. On means the Pal may read the owner's own logs. */
function PalTasteToggle({
  on,
  disabled,
  onToggle,
}: {
  on: boolean;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={() => onToggle(!on)} aria-pressed={on}>
      <span>
        <strong>Taste read {on ? "on" : "off"}</strong>
        <small>{on ? "Your favourite drink, diary, drops and saves shape picks" : "Pal won't read your favourite drink, diary, drops or saves"}</small>
      </span>
    </button>
  );
}

/**
 * The signed-out welcome, the /pal launch screen (docs/design/LAUNCH_SCREENS.md):
 * kicker, heading, one primary action, and the map as the quiet way back.
 *
 * Extracted from PalExperience so the launch-screen audit can render it on its
 * own. The meeting copy names nobody, so the experience paints this screen on
 * the server rather than holding it behind the ready flag. Home and onboarding
 * still wait for that flag, because they name the Pal or the viewer. The
 * written ask stays with the heading at every width.
 */
function PalMeetingScreen({
  appearance,
  onMeet,
  pending = false,
}: {
  appearance: PubPalAppearance;
  onMeet: () => void;
  pending?: boolean;
}) {
  const clientReady = useClientReady();
  const yearDoor = useYearDoor();
  const speech = palMeetingSpeech(yearDoor);
  const meet = (
    <button type="button" onClick={onMeet} disabled={!clientReady || pending} aria-busy={pending || undefined}>
      Meet your Pub Pal
    </button>
  );
  return (
    <main id="main" className="palExperience palMeeting">
      <Screen
        as="section"
        className="palMeetingStage"
        title="Plan your night with Pub Pal"
        titleId="pal-meeting-title"
        lede={yearDoor
          ? "Your Year in Pints lives here. Your Pal reads back the nights you kept, the stops you walked and the prices you mapped. Free, always."
          : "Tell me where you fancy going and what you’d pay for a pint."}
        answer={
          <>
            <PalMeetingAsk question={speech} />
            {pending ? <p role="status">Opening your Pub Pal…</p> : null}
          </>
        }
        // This is a form screen: its one painted control is the chat box's
        // own send, under the question it answers (#3363).
        secondary={
          <>
            {meet}
            <p>You choose your Pal’s look, voice and what it can remember.</p>
            <MapDoorLink>Back to the map</MapDoorLink>
          </>
        }
      >
        <div className="palMeetingPortrait">
          <PalPortrait appearance={appearance} name="Unclaimed Pub Pal" state="noticing" priority sizes="(max-width: 1023px) 136px, min(25.6rem, 35.2vw)" />
          <svg className="palNote" viewBox="0 0 84 80" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
            <path d="m15 29 20-6 6 32-15 5zM18 35l17-5m7-7 21 6-11 31-14-4m5-26 18 6M35 16l-4-5m11 4 1-8m5 10 5-4M19 69q22-4 44-1" />
          </svg>
          <svg className="palNote" viewBox="0 0 84 80" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" fill="none" aria-hidden="true">
            <path d="M59 42Q36 15 59 13q23 2 0 29z" /><circle cx="59" cy="24" r="4" />
            <path d="M18 57c-6-22 26-26 24-5-1 16-23 7-6-2 7-4 24 7 24-6" strokeDasharray="4 5" />
            <circle cx="18" cy="60" r="4" />
          </svg>
        </div>
      </Screen>
    </main>
  );
}

/** The Pal asks only what the screen gives a way to answer. */
function palMeetingSpeech(yearDoor: boolean): string {
  return yearDoor ? "There you are. Shall we read your year back?" : "There you are. What kind of night are we making?";
}

type PalControlPatch = Partial<Pick<PubPal, "muted" | "hidden" | "crewVisible" | "appearance">>;

function PalHomeScreen({
  pal,
  palAnimationState,
  setPalAnimationState,
  controlSaving,
  saving,
  updateControl,
  updateProposalPreference,
  removePal,
  exportMemories,
  memories,
  onMemoryChange,
  editingMemoryId,
  editingMemoryValue,
  setEditingMemoryValue,
  saveMemoryCorrection,
  setEditingMemoryId,
  beginMemoryCorrection,
  removeMemory,
  error,
  clearError,
}: {
  pal: PubPal;
  palAnimationState: PalAnimationState;
  setPalAnimationState: Dispatch<SetStateAction<PalAnimationState>>;
  controlSaving: boolean;
  saving: boolean;
  updateControl: (patch: PalControlPatch) => Promise<boolean>;
  updateProposalPreference: (kind: "memories" | "routes" | "taste", enabled: boolean) => Promise<void>;
  removePal: () => Promise<void>;
  exportMemories: () => Promise<void>;
  memories: PubPalMemory[];
  onMemoryChange: () => void;
  editingMemoryId: string;
  editingMemoryValue: string;
  setEditingMemoryValue: Dispatch<SetStateAction<string>>;
  saveMemoryCorrection: (memoryId: string) => Promise<void>;
  setEditingMemoryId: Dispatch<SetStateAction<string>>;
  beginMemoryCorrection: (memory: PubPalMemory) => void;
  removeMemory: (memory: PubPalMemory) => Promise<void>;
  error: string | null;
  clearError: () => void;
}) {
  const visiblePalState: PalAnimationState = pal.muted ? "sleeping" : palAnimationState;
  const proposalPreferences = pal.proposalPreferences ?? { memories: true, routes: true };
  // The voice panel publishes its live levels here and the portrait reads
  // them, so the head turns, leans and nods with the conversation.
  const [voiceSignal] = useState(createPalVoiceSignal);
  const [trying, setTrying] = useState<PubPalAppearance | null>(null);
  const [lookFailed, setLookFailed] = useState(false);
  const tryLook = (appearance: PubPalAppearance | null) => {
    clearError();
    setLookFailed(false);
    setTrying(appearance);
  };
  const { targetRef: lookButton, press } = useFocusHandoff<HTMLButtonElement>();
  // Seeded by the Pal's own id: the same genome on every device and visit.
  const genome = useMemo(() => palGenomeFor(pal.id, pal.personality), [pal.id, pal.personality]);
  return (
    <main id="main" className="palExperience palHome">
      <section className="palHomeHero" aria-labelledby="pal-home-title">
        <div className="palHomePortrait">
          <PalPortrait appearance={trying ?? pal.appearance} name={pal.name} state={visiblePalState} genome={genome} signal={voiceSignal} />
          {trying ? null : <p className="palSpeech">{palStateSpeech[visiblePalState]}</p>}
        </div>
        <div className="palHomeCopy">
          <p className="palEyebrow">Your Pub Pal</p>
          <h1 id="pal-home-title" tabIndex={-1}>{pal.name}</h1>
          <p className="palHomeLead">Your {pal.appearance.species}, set up for your nights out. You decide what it can do.</p>
          {trying ? (
            <PalLookEditor trying={trying} saving={controlSaving} error={lookFailed ? error : null} onTry={setTrying} onCancel={(event) => press(event, () => tryLook(null))}
              onSave={(event) => press(event, () => void updateControl({ appearance: trying }).then((saved) => { setLookFailed(!saved); if (saved) setTrying(null); }))} />
          ) : pubPalMascotModelSrc(pal.appearance.species) ? (
            <Button ref={lookButton} type="button" variant="secondary" shape="pill" className="palLookOpen" disabled={controlSaving || saving}
              onClick={() => tryLook(pal.appearance)}><Shirt size={ICON_SIZE.inline} aria-hidden="true" /> Change its look</Button>
          ) : null}
          <div className="palPrintRow">
            <PalPrint print={genome.print} />
            <span>{pal.name}&apos;s print. No other Pal has this one.</span>
          </div>
          <PalHomeAsk palName={pal.name} memories={memories} />
          <PubPalVoice muted={pal.muted} onStateChange={setPalAnimationState} palName={pal.name} signal={voiceSignal} appearance={pal.appearance} genome={genome} onMemoryChange={onMemoryChange} />
        </div>
      </section>
      <PalNightQuestion muted={pal.muted} palName={pal.name} />
      <PalYear palName={pal.name} print={genome.print} readsAccount={palTasteAllowed(proposalPreferences)} />
      <PalQuestStamps pal={pal} print={genome.print} />
      <section className="palControls" aria-labelledby="pal-controls-title">
        <div>
          <p className="palEyebrow">Boundaries</p>
          <h2 id="pal-controls-title">You stay in control.</h2>
          <p>Your Pal only talks when you ask. It only remembers facts you&apos;ve approved.</p>
        </div>
        <div className="palControlGrid">
          <button type="button" disabled={controlSaving || saving} onClick={() => void updateControl({ muted: !pal.muted })} aria-pressed={pal.muted}>
            {pal.muted ? <VolumeX size={ICON_SIZE.inline} /> : <Volume2 size={ICON_SIZE.inline} />}
            <span><strong>{pal.muted ? "Muted" : "Voice allowed"}</strong><small>{pal.muted ? "Tap to allow voice" : "Tap to mute everywhere"}</small></span>
          </button>
          <button type="button" disabled={controlSaving || saving} onClick={() => void updateControl({ hidden: !pal.hidden })} aria-pressed={pal.hidden}>
            {pal.hidden ? <EyeOff size={ICON_SIZE.inline} /> : <Eye size={ICON_SIZE.inline} />}
            <span><strong>{pal.hidden ? "Hidden" : "Visible"}</strong><small>{pal.hidden ? "Pal shortcuts are off" : "Pal can appear in shortcuts"}</small></span>
          </button>
          {/* Pals walk together (lib/crewPals.ts): off until the person turns it
              on, and only crew members of the same plan ever see it. */}
          <button type="button" disabled={controlSaving || saving} onClick={() => void updateControl({ crewVisible: pal.crewVisible !== true })} aria-pressed={pal.crewVisible === true}>
            <UsersRound size={ICON_SIZE.inline} />
            <span><strong>{pal.crewVisible ? "Shown to your crew" : "Private to you"}</strong><small>{pal.crewVisible ? "Your crew sees it walk on a plan's map" : "Tap to let your crew see it walk on a plan's map"}</small></span>
          </button>
          <button type="button" disabled={controlSaving || saving} onClick={() => void updateProposalPreference("memories", !proposalPreferences.memories)} aria-pressed={proposalPreferences.memories}>
            <ShieldCheck size={ICON_SIZE.inline} />
            <span><strong>Memory proposals {proposalPreferences.memories ? "on" : "off"}</strong><small>{proposalPreferences.memories ? "Every suggestion still needs your approval" : "Pal won't suggest facts to remember"}</small></span>
          </button>
          <button type="button" disabled={controlSaving || saving} onClick={() => void updateProposalPreference("routes", !proposalPreferences.routes)} aria-pressed={proposalPreferences.routes}>
            <MapPinned size={ICON_SIZE.inline} />
            <span><strong>Route proposals {proposalPreferences.routes ? "on" : "off"}</strong><small>{proposalPreferences.routes ? "Only suggests. You confirm every change" : "Pal won't suggest route changes"}</small></span>
          </button>
          <PalTasteToggle on={palTasteAllowed(proposalPreferences)} disabled={controlSaving || saving} onToggle={(next) => void updateProposalPreference("taste", next)} />
          <button className="palDanger" type="button" disabled={controlSaving || saving} onClick={() => void removePal()}>
            <Trash2 size={ICON_SIZE.inline} />
            <span><strong>Delete {pal.name}</strong><small>Deletes the Pal and every confirmed memory</small></span>
          </button>
        </div>
      </section>
      <section className="palMemoryControls" aria-labelledby="pal-memory-title">
        <div className="palMemoryControls__header">
          <div>
            <p className="palEyebrow">Memories</p>
            <h2 id="pal-memory-title">What {pal.name} remembers.</h2>
            <p>Only facts you approve shape suggestions. Correct or delete any of them. Your audio and full chat transcripts never become memories.</p>
          </div>
          <button type="button" onClick={() => void exportMemories()} disabled={saving}><Download size={16} /> Download my memories</button>
        </div>
        {memories.length ? (
          <ul className="palMemoryList">
            {memories.map((memory) => (
              <li key={memory.id}>
                <div className="palMemoryList__meta"><span>{memory.kind.replaceAll("_", " ")}</span><small>{memory.provenance.replaceAll("_", " ")}</small></div>
                {editingMemoryId === memory.id ? (
                  <div className="palMemoryList__edit">
                    <label><span>Correct this memory</span><textarea value={editingMemoryValue} onChange={(event) => setEditingMemoryValue(event.target.value)} maxLength={500} rows={3} disabled={saving} /></label>
                    <div><button type="button" disabled={saving || !editingMemoryValue.trim()} onClick={() => void saveMemoryCorrection(memory.id)}>Save correction</button><button type="button" className="palSecondary" disabled={saving} onClick={() => { setEditingMemoryId(""); setEditingMemoryValue(""); }}>Cancel</button></div>
                  </div>
                ) : (
                  <p>{memory.value}</p>
                )}
                <div className="palMemoryList__actions">
                  {editingMemoryId !== memory.id ? <button type="button" disabled={saving} onClick={() => beginMemoryCorrection(memory)}>Correct</button> : null}
                  <button type="button" className="palDanger" disabled={saving} onClick={() => void removeMemory(memory)}><Trash2 size={16} /> Delete</button>
                </div>
              </li>
            ))}
          </ul>
        ) : <div className="palMemoryEmpty"><ShieldCheck /><p>No saved memories yet. {pal.name} can still help with tonight&apos;s route.</p></div>}
        {error && !lookFailed ? <p className="palError" role="alert">{error}</p> : null}
      </section>
    </main>
  );
}

export default function PalExperience() {
  const { user, session, loading, configured, getCurrentUserId } = useAuth();
  const palViewerSession = useViewerSession();
  // The account gate is a claim about the viewer, so it waits for the live
  // session rather than reading a null user as a settled sign-out.
  const showPalAccountGate = palViewerSession.signedOut;
  const clientReady = useClientReady();
  const [anonymousOwner] = useState(anonymousPalDraftOwner);
  const [draftOwner, setDraftOwner] = useState("");
  const [mode, setMode] = useState<"meeting" | "onboarding" | "home">("meeting");
  const [step, setStep] = useState<number>(PAL_FIRST_STEP);
  const [draft, setDraft] = useState<PubPalDraft>(DEFAULT_PAL_DRAFT);
  const [privacy, setPrivacy] = useState<PrivacyState>(DEFAULT_PRIVACY);
  const [pal, setPal] = useState<PubPal | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memories, setMemories] = useState<PubPalMemory[]>([]);
  const [palAnimationState, setPalAnimationState] = useState<PalAnimationState>("idle");
  const [editingMemoryId, setEditingMemoryId] = useState("");
  const [editingMemoryValue, setEditingMemoryValue] = useState("");
  const [controlSaving, setControlSaving] = useState(false);
  const [activeOwnerId, setActiveOwnerId] = useState("");
  const activeOwnerRef = useRef("");
  const palMutationRef = useRef<{ ownerId: string; requestId: number } | null>(null);
  const controlSavingRef = useRef<{ ownerId: string; requestId: number } | null>(null);
  const controlRequestIdRef = useRef(0);
  const palAnimationTimerRef = useRef(0);

  // One animation at a time: a new one cancels the last one's return to idle,
  // and leaving the page cancels it too, so no timer fires after unmount.
  useEffect(() => () => window.clearTimeout(palAnimationTimerRef.current), []);
  const playPalAnimation = (state: PalAnimationState, ms: number) => {
    window.clearTimeout(palAnimationTimerRef.current);
    setPalAnimationState(state);
    palAnimationTimerRef.current = window.setTimeout(() => setPalAnimationState("idle"), ms);
  };

  useEffect(() => {
    if (loading) return;
    const owner = user?.id ?? anonymousOwner;
    if (owner === draftOwner) return;
    let restored = readPalOnboardingDraft(owner);
    if (user && !restored) {
      const anonymousDraft = readPalOnboardingDraft(anonymousOwner);
      if (anonymousDraft) {
        restored = anonymousDraft;
        writePalOnboardingDraft(owner, { step: restored.step, draft: restored.draft, privacy: restored.privacy });
        clearPalOnboardingDraft(anonymousOwner);
      }
    }
    restored ??= migrateLegacyPalOnboardingDraft(owner);
    const rememberedCompanion = readFirstRunCompanion();
    const firstRunDraft = rememberedCompanion
      ? {
          ...DEFAULT_PAL_DRAFT,
          appearance: {
            ...DEFAULT_PAL_DRAFT.appearance,
            species: rememberedCompanion,
          },
        }
      : DEFAULT_PAL_DRAFT;
    // The meeting screen paints before the owner settles, so "Meet your Pub
    // Pal" can already have opened onboarding. On that first settle keep the
    // viewer's choice; a later owner change still starts from the meeting.
    const firstSettle = draftOwner === "";
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setDraftOwner(owner);
      setMode((current) =>
        restored || (firstSettle && current === "onboarding") ? "onboarding" : "meeting",
      );
      setStep(restored?.step ?? PAL_FIRST_STEP);
      setDraft(restored?.draft ?? firstRunDraft);
      setPrivacy(restored?.privacy ?? DEFAULT_PRIVACY);
    });
    return () => { cancelled = true; };
  }, [anonymousOwner, draftOwner, loading, user]);

  // Back walks the setup steps without leaving /pal. The draft keeps the choices.
  useStepHistory(Math.max(step, PAL_FIRST_STEP) as (typeof PAL_SETUP_STEPS)[number], setStep, {
    steps: PAL_SETUP_STEPS,
    first: PAL_FIRST_STEP,
    enabled: mode === "onboarding",
  });

  useEffect(() => {
    if (mode !== "onboarding" || !draftOwner) return;
    const save = () => writePalOnboardingDraft(draftOwner, {
      step: Math.max(PAL_FIRST_STEP, Math.min(4, step)) as (typeof PAL_SETUP_STEPS)[number],
      draft,
      privacy,
    });
    const timer = window.setTimeout(save, 200);
    // A reload inside the 200 ms wait would restore a stale step, so the page
    // leaving writes the draft at once.
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [draft, draftOwner, mode, privacy, step]);

  useEffect(() => {
    if (!draftOwner) return;
    return subscribePalOnboardingDraft(draftOwner, () => {
      const restored = readPalOnboardingDraft(draftOwner);
      if (!restored) return;
      setStep(restored.step);
      setDraft(restored.draft);
      setPrivacy(restored.privacy);
      setMode("onboarding");
    });
  }, [draftOwner]);

  useEffect(() => {
    const ownerId = user?.id ?? "";
    const controller = new AbortController();
    activeOwnerRef.current = ownerId;
    queueMicrotask(() => {
      if (activeOwnerRef.current !== ownerId) return;
      setActiveOwnerId(ownerId);
      setPal(null);
      setMemories([]);
      setEditingMemoryId("");
      setEditingMemoryValue("");
      setError(null);
      setActivePlanPalContext(null, getCurrentUserId());
      palMutationRef.current = null;
      setSaving(false);
      controlSavingRef.current = null;
      setControlSaving(false);
      setReady(!ownerId);
    });
    if (!ownerId) return () => controller.abort();

    void authedActionFetch("/api/pub-pal", { signal: controller.signal }, { requiresIdentity: true })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as { pal?: PubPal | null };
        if (controller.signal.aborted || activeOwnerRef.current !== ownerId) return;
        const next = response.ok ? body.pal ?? null : readStoredPal(getCurrentUserId());
        if (next?.ownerId === ownerId) {
          setActivePlanPalContext({ id: next.id, name: next.name }, getCurrentUserId());
          writeStored(LOCAL_PAL_KEY, next);
          setPal(next);
          setDraft({
            name: next.name,
            appearance: next.appearance,
            personality: next.personality,
            voice: next.voice,
          });
          setPrivacy((current) => ({ ...current, proposeMemories: next.proposalPreferences?.memories === true, visible: !next.hidden, muted: next.muted }));
          setMode("home");
          const storedPrivacy = readStored(`${PRIVACY_KEY}:${ownerId}`);
          if (storedPrivacy) {
            try {
              const parsed = JSON.parse(storedPrivacy) as { proposeMemories?: unknown };
              setPrivacy((current) => ({
                ...current,
                proposeMemories: next.proposalPreferences?.memories ?? parsed.proposeMemories !== false,
                visible: !next.hidden,
                muted: next.muted,
              }));
            } catch {
              // Invalid local consent fails closed: proposals remain disabled.
            }
          }
          void authedActionFetch("/api/pub-pal/memories", { signal: controller.signal }, { requiresIdentity: true })
            .then(async (memoryResponse) => {
              const memoryBody = await memoryResponse.json().catch(() => ({})) as { memories?: PubPalMemory[] };
              if (!controller.signal.aborted && activeOwnerRef.current === ownerId && memoryResponse.ok) setMemories(memoryBody.memories ?? []);
            })
            .catch(() => {});
        }
        if (!controller.signal.aborted && activeOwnerRef.current === ownerId) setReady(true);
      })
      .catch(() => {
        if (controller.signal.aborted || activeOwnerRef.current !== ownerId) return;
        const next = readStoredPal(getCurrentUserId());
        if (next?.ownerId === ownerId) {
          setActivePlanPalContext({ id: next.id, name: next.name }, getCurrentUserId());
          setPal(next);
          setMode("home");
        }
        setReady(true);
      });
    return () => controller.abort();
  }, [user?.id, getCurrentUserId]);

  // The new screen inherits the setup scroll position. Return to the top and
  // focus the Pal's name because the setup button is gone.
  const previousMode = useRef(mode);
  useEffect(() => {
    const created = previousMode.current === "onboarding" && mode === "home";
    previousMode.current = mode;
    if (!created) return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.getElementById("pal-home-title")?.focus({ preventScroll: true });
  }, [mode]);

  const updateAppearance = (patch: Partial<PubPalAppearance>) => {
    setDraft((current) => ({
      ...current,
      appearance: { ...current.appearance, ...patch },
    }));
  };

  const createPal = async () => {
    if (!user) return;
    if (palMutationRef.current || controlSavingRef.current) return;
    const ownerId = user.id;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    palMutationRef.current = lock;
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/pub-pal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...draft,
          hidden: !privacy.visible,
          muted: privacy.muted,
          proposalPreferences: { memories: privacy.proposeMemories, routes: true },
        }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { pal?: PubPal; error?: string };
      if (!response.ok || !body.pal) throw new Error(errorMessageFrom(body, "We couldn't create your Pal."));

      const next = body.pal;
      if (activeOwnerRef.current !== ownerId || next.ownerId !== ownerId) return;

      writeStored(LOCAL_PAL_KEY, next);
      writeStored(`${PRIVACY_KEY}:${ownerId}`, { proposeMemories: privacy.proposeMemories });
      setPal(next);
      setActivePlanPalContext({ id: next.id, name: next.name }, getCurrentUserId());
      setMode("home");
      clearPalOnboardingDraft(draftOwner);
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setError(cause instanceof Error ? cause.message : "We couldn't create your Pal.");
    } finally {
      if (palMutationRef.current === lock) {
        palMutationRef.current = null;
        setSaving(false);
      }
    }
  };

  const updateControl = async (patch: PalControlPatch): Promise<boolean> => {
    if (!pal || controlSavingRef.current || palMutationRef.current) return false;
    const ownerId = pal.ownerId;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    controlSavingRef.current = lock;
    setControlSaving(true);
    setError(null);
    const optimistic = { ...pal, ...patch, updatedAt: new Date().toISOString() };
    setPal(optimistic);
    writeStored(LOCAL_PAL_KEY, optimistic);
    try {
      const response = await authedActionFetch("/api/pub-pal", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { pal?: PubPal; error?: unknown };
      if (!response.ok || !body.pal) {
        throw new Error(errorMessageFrom(body, "We couldn't save that Pal setting."));
      }
      if (activeOwnerRef.current !== ownerId || body.pal.ownerId !== ownerId) return false;
      setPal(body.pal);
      writeStored(LOCAL_PAL_KEY, body.pal);
      // A Pal the person just unmuted stretches awake. Any other setting
      // gets the plain "saved" celebration.
      const woke = patch.muted === false && !body.pal.muted;
      playPalAnimation(woke ? "waking" : "celebrating", woke ? PAL_WAKE_MS : 900);
      return true;
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return false;
      setPalAnimationState("error");
      setPal(pal);
      writeStored(LOCAL_PAL_KEY, pal);
      setError(
        offlineOrMessage(cause instanceof Error
            ? cause.message
            : "We couldn't save that Pal setting.")
      );
      return false;
    } finally {
      if (controlSavingRef.current === lock) {
        controlSavingRef.current = null;
        setControlSaving(false);
      }
    }
  };

  const updateProposalPreference = async (kind: "memories" | "routes" | "taste", enabled: boolean) => {
    if (!pal || controlSavingRef.current || palMutationRef.current) return;
    const ownerId = pal.ownerId;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    controlSavingRef.current = lock;
    setControlSaving(true);
    const previous = { ...pal, proposalPreferences: pal.proposalPreferences ?? { memories: true, routes: true } };
    const proposalPreferences = { ...previous.proposalPreferences, [kind]: enabled };
    const optimistic = { ...pal, proposalPreferences, updatedAt: new Date().toISOString() };
    setPal(optimistic);
    if (kind === "memories") setPrivacy((current) => ({ ...current, proposeMemories: enabled }));
    writeStored(LOCAL_PAL_KEY, optimistic);
    try {
      const response = await authedActionFetch("/api/pub-pal", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalPreferences }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { pal?: PubPal; error?: string };
      if (!response.ok || !body.pal) throw new Error(errorMessageFrom(body, "We couldn't save your suggestion settings."));
      if (activeOwnerRef.current !== ownerId || body.pal.ownerId !== ownerId) return;
      setPal(body.pal);
      writeStored(LOCAL_PAL_KEY, body.pal);
      playPalAnimation("celebrating", 900);
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setPal(previous);
      setPrivacy((current) => ({ ...current, proposeMemories: previous.proposalPreferences.memories }));
      writeStored(LOCAL_PAL_KEY, previous);
      setError(cause instanceof Error ? cause.message : "We couldn't save your suggestion settings.");
      setPalAnimationState("error");
    } finally {
      if (controlSavingRef.current === lock) {
        controlSavingRef.current = null;
        setControlSaving(false);
      }
    }
  };

  const beginMemoryCorrection = (memory: PubPalMemory) => {
    setEditingMemoryId(memory.id);
    setEditingMemoryValue(memory.value);
  };

  const saveMemoryCorrection = async (memoryId: string) => {
    if (!editingMemoryValue.trim() || !pal || palMutationRef.current || controlSavingRef.current) return;
    const ownerId = pal.ownerId;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    palMutationRef.current = lock;
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch(`/api/pub-pal/memories/${encodeURIComponent(memoryId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ value: editingMemoryValue }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { memory?: PubPalMemory; error?: string };
      if (!response.ok || !body.memory) throw new Error(errorMessageFrom(body, "We couldn't save that correction."));
      if (activeOwnerRef.current !== ownerId) return;
      setMemories((current) => current.map((memory) => memory.id === memoryId ? body.memory! : memory));
      setEditingMemoryId("");
      setEditingMemoryValue("");
      playPalAnimation("celebrating", 900);
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setError(cause instanceof Error ? cause.message : "We couldn't save that correction.");
      setPalAnimationState("error");
    } finally {
      if (palMutationRef.current === lock) {
        palMutationRef.current = null;
        setSaving(false);
      }
    }
  };

  const removeMemory = async (memory: PubPalMemory) => {
    if (!pal || palMutationRef.current || controlSavingRef.current || !window.confirm(`Delete this confirmed memory?\n\n${memory.value}`)) return;
    const ownerId = pal.ownerId;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    palMutationRef.current = lock;
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch(`/api/pub-pal/memories/${encodeURIComponent(memory.id)}`, { method: "DELETE" }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "We couldn't delete that memory."));
      if (activeOwnerRef.current !== ownerId) return;
      setMemories((current) => current.filter((item) => item.id !== memory.id));
      if (editingMemoryId === memory.id) {
        setEditingMemoryId("");
        setEditingMemoryValue("");
      }
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setError(cause instanceof Error ? cause.message : "We couldn't delete that memory.");
    } finally {
      if (palMutationRef.current === lock) {
        palMutationRef.current = null;
        setSaving(false);
      }
    }
  };

  const exportMemories = async () => {
    if (!pal || palMutationRef.current || controlSavingRef.current) return;
    const ownerId = pal.ownerId;
    const palName = pal.name;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    palMutationRef.current = lock;
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/pub-pal/memories/export", {}, { requiresIdentity: true });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(errorMessageFrom(body, "We couldn't download your Pal's memories."));
      }
      const blob = await response.blob();
      if (activeOwnerRef.current !== ownerId) return;
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `pubmaxx-pal-memory-${palName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "export"}.json`;
      anchor.click();
      URL.revokeObjectURL(href);
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setError(cause instanceof Error ? cause.message : "We couldn't download your Pal's memories.");
    } finally {
      if (palMutationRef.current === lock) {
        palMutationRef.current = null;
        setSaving(false);
      }
    }
  };

  const removePal = async () => {
    if (!pal || palMutationRef.current || controlSavingRef.current || !window.confirm(`Delete ${pal.name} and every confirmed memory?`)) return;
    const ownerId = pal.ownerId;
    const lock = { ownerId, requestId: ++controlRequestIdRef.current };
    palMutationRef.current = lock;
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/pub-pal", { method: "DELETE" }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "We couldn't delete your Pal."));
      if (activeOwnerRef.current !== ownerId) return;
      revokePalVoiceCall();
      removeStored(LOCAL_PAL_KEY);
      removeStored(`${PRIVACY_KEY}:${ownerId}`);
      setActivePlanPalContext(null, getCurrentUserId());
      setMemories([]);
      setPal(null);
      setDraft(DEFAULT_PAL_DRAFT);
      setPrivacy(DEFAULT_PRIVACY);
      setStep(PAL_FIRST_STEP);
      setMode("meeting");
      clearPalOnboardingDraft(draftOwner);
    } catch (cause) {
      if (activeOwnerRef.current !== ownerId) return;
      setError(cause instanceof Error ? cause.message : "We couldn't delete your Pal.");
    } finally {
      if (palMutationRef.current === lock) {
        palMutationRef.current = null;
        setSaving(false);
      }
    }
  };

  const ownerTransitioning = !loading && (
    activeOwnerId !== (user?.id ?? "") ||
    draftOwner !== (user?.id ?? anonymousOwner)
  );
  if (loading || !ready || ownerTransitioning) {
    return (
      <>
        <SiteNav />
        <PalMeetingScreen
          pending={mode === "onboarding"}
          appearance={draft.appearance}
          onMeet={() => setMode("onboarding")}
        />
      </>
    );
  }

  if (mode === "home" && pal && user && pal.ownerId === user.id) {
    return (
      <>
        <SiteNav />
        <PalHomeScreen
          pal={pal}
          palAnimationState={palAnimationState}
          setPalAnimationState={setPalAnimationState}
          controlSaving={controlSaving}
          saving={saving}
          updateControl={updateControl}
          updateProposalPreference={updateProposalPreference}
          removePal={removePal}
          exportMemories={exportMemories}
          memories={memories}
          onMemoryChange={() => {
            const ownerId = user.id;
            const auth = captureAccountAuth(ownerId, session);
            void accountBoundFetch(auth, "/api/pub-pal/memories").then(async (response) => {
              const body = await response.json() as { memories?: PubPalMemory[] };
              if (response.ok && activeOwnerRef.current === ownerId) setMemories(body.memories ?? []);
            }).catch(() => {});
          }}
          editingMemoryId={editingMemoryId}
          editingMemoryValue={editingMemoryValue}
          setEditingMemoryValue={setEditingMemoryValue}
          saveMemoryCorrection={saveMemoryCorrection}
          setEditingMemoryId={setEditingMemoryId}
          beginMemoryCorrection={beginMemoryCorrection}
          removeMemory={removeMemory}
          error={error}
          clearError={() => setError(null)}
        />
      </>
    );
  }

  if (mode === "meeting" && showPalAccountGate && !user && clientReady) {
    return <><SiteNav showSignIn={false} /><PalSignInGate /></>;
  }

  if (mode === "meeting") {
    return (
      <>
        <SiteNav />
        <PalMeetingScreen
          appearance={draft.appearance}
          onMeet={() => setMode("onboarding")}
        />
      </>
    );
  }

  // Steps 1 and 4 carry their own Sign in for a signed-out visitor, so the nav leaves its one out.
  const stepHasSignIn = showPalAccountGate && configured && (step === 1 || step === 4);
  return (
    <>
      <SiteNav showSignIn={!stepHasSignIn} />
      <PalOnboardingScreen
        step={step}
        setMode={setMode}
        setStep={setStep}
        draft={draft}
        setDraft={setDraft}
        privacy={privacy}
        setPrivacy={setPrivacy}
        updateAppearance={updateAppearance}
        showPalAccountGate={showPalAccountGate}
        configured={configured}
        error={error}
        signedIn={Boolean(user)}
        saving={saving}
        createPal={createPal}
      />
    </>
  );
}

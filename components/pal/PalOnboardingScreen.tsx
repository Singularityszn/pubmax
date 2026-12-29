"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, LockKeyhole, ShieldCheck, Shuffle } from "lucide-react";
import SignInButton from "@/components/auth/SignInButton";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Chip } from "@/components/ui/chip";
import {
  DEFAULT_PAL_DRAFT, PAL_ONBOARDING_SPECIES, PAL_VOICES, SIGNAL_FAMILIES,
  type PubPalAppearance, type PubPalDraft, type PalOnboardingPrivacy,
} from "@/lib/pubPal";
import PalPortrait from "./PalPortrait";
import { PubPalMascot } from "./PubPalMascot";
import "./palOnboarding.css";

export const PAL_SETUP_STEPS = [1, 2, 3, 4] as const;
export const PAL_FIRST_STEP = PAL_SETUP_STEPS[0];
const PAL_STEP_COUNT = PAL_SETUP_STEPS.length;

const speciesCopy = {
  robin: { title: "Circuit Robin", note: "Bright · grounded" },
  greyhound: { title: "Greyhound", note: "Loyal · perceptive" },
  cat: { title: "Black Cat", note: "Calm · mischievous" },
  fox: { title: "Fox", note: "Curious · quick" },
  pigeon: { title: "Pigeon", note: "Streetwise · social" },
  badger: { title: "Badger", note: "Steady · protective" },
  corgi: { title: "Corgi", note: "Bright · encouraging" },
  hound: { title: "Signal Hound", note: "Legacy companion" },
  raven: { title: "Raven", note: "Legacy companion" },
  rabbit: { title: "Rabbit", note: "Alert · spontaneous" },
  turtle: { title: "Turtle", note: "Steady · thoughtful" },
  squirrel: { title: "Squirrel", note: "Social · excitable" },
  bot: { title: "Night bot", note: "Precise · expressive" },
} as const;

const names = ["Miso", "Nova", "Pixel", "Chilli", "Ripley", "Bowie", "Gizmo", "Trinity", "Mabel", "Teddy", "Bonnie", "Arthur"];

const voiceCopy = {
  ember: "Warm and grounded",
  velvet: "Calm and nocturnal",
  signal: "Bright and synthetic",
} as const;

export const signalCopy = {
  beer: "Amber",
  gin: "Crystal",
  rum: "Copper",
  whisky: "Faceted",
  brandy: "Polished",
  vodka: "Ice",
} as const;

const materialCopy: Record<PubPalAppearance["material"], string> = {
  hologram: "Hologram",
  chrome: "Chrome",
  glass: "Glass",
};

const accessoryCopy: Record<PubPalAppearance["accessory"], string> = {
  none: "None",
  collar: "Signal collar",
  monocle: "Data lens",
  "signal-ring": "Signal ring",
};

const greetings: Partial<Record<PubPalAppearance["species"], string>> = {
  robin: "You pick the patch. I’ll find the pints.",
  greyhound: "Three stops? I’ll keep the walks short.",
  cat: "Quiet corner? Now you’re talking.",
  fox: "Know a shortcut? I know a few pubs.",
  pigeon: "Meet by the station? I’m already there.",
  badger: "A snug, a pint and a proper catch-up.",
  corgi: "Who’s coming? I’ll make room for the lot.",
};

function PalCard({ draft, step, change }: {
  draft: PubPalDraft;
  step: number;
  change: (patch: Partial<PubPalAppearance>) => void;
}) {
  const { appearance, voice, name } = draft;
  const { species, signalAffinity, material, accessory } = appearance;
  const { title, note } = speciesCopy[species];
  const picking = step === 1;
  const review = step === PAL_STEP_COUNT;
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  function move(by: number) {
    const cast = PAL_ONBOARDING_SPECIES;
    const current = Math.max(0, cast.findIndex((entry) => entry === species));
    change({ species: cast[(current + by + cast.length) % cast.length]! });
  }
  const greeting = greetings[species] ?? note;
  const look = [signalCopy[signalAffinity], materialCopy[material], accessory === "none" ? null : accessoryCopy[accessory]].filter(Boolean).join(" · ");
  const captions = [
    greeting,
    look,
    "I’ll only speak when you ask.",
    `${title} · ${look} · ${voice.id.charAt(0).toUpperCase() + voice.id.slice(1)}`,
  ];
  return (
    <div className="palDeck" data-species={species}>
      {picking && <IconButton aria-label="Previous Pal" onClick={() => move(-1)}><ChevronLeft size={ICON_SIZE.control} /></IconButton>}
      <div
        className={`palTicket${review ? " palReviewStamp" : ""}${picking ? "" : ` palPortrait-${signalAffinity}`}`}
        onPointerDown={(event) => {
          if (!picking || !event.isPrimary || event.button !== 0) return;
          start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { start.current = null; }}
        onPointerUp={(event) => {
          if (start.current?.id !== event.pointerId) return;
          const dx = event.clientX - start.current.x;
          const dy = event.clientY - start.current.y;
          start.current = null;
          if (Math.abs(dx) > Math.max(36, Math.abs(dy))) move(dx < 0 ? 1 : -1);
        }}
      >
        <PalPortrait
          key={species}
          compact={picking}
          sizes={picking ? "(min-width: 960px) 256px, 176px" : "(min-width: 960px) 256px, 88px"}
          appearance={{ ...appearance, accessory: "none" }}
          name={name.trim() || title}
          state={step === 3 ? "speaking" : "noticing"}
        />
        <svg className="palDoodle" viewBox="0 0 240 96" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
          <path d="M9 62l11-2m-8-16 12 6m-1-17 7 10M204 24l4-12 3 11 10 2-10 4-3 11-4-11-9-3z" strokeWidth="2" strokeLinejoin="round" />
          <path d="M202 77c25 4 29-23 17-20-14 4-2 37 16 15" strokeDasharray="3 4" strokeWidth="1.5" />
        </svg>
        {review && (
          <svg className="palPostmark" viewBox="0 0 70 48" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="24" cy="24" r="21" /><circle cx="24" cy="24" r="17" strokeDasharray="2 2" />
            <path d="M16 16h16l-3 17H19zM17 21h14M38 16q7-5 15 0t15 0m-30 8q7-5 15 0t15 0m-30 8q7-5 15 0t15 0" />
          </svg>
        )}
        <div className="palTicketText" aria-live="polite" aria-atomic="true">
          <strong>{picking ? title : name.trim() || title}</strong>
          <p>{captions[step - 1]}</p>
        </div>
      </div>
      {picking && <IconButton aria-label="Next Pal" onClick={() => move(1)}><ChevronRight size={ICON_SIZE.control} /></IconButton>}
    </div>
  );
}

function ChoiceButton({ selected, title, note, onClick, colour }: {
  selected: boolean;
  title: string;
  note?: string;
  onClick: () => void;
  colour?: PubPalAppearance["signalAffinity"];
}) {
  return (
    <button type="button" className="palOption" aria-pressed={selected} onClick={onClick}>
      {colour && <i className={`palPortrait-${colour}`} aria-hidden="true" />}
      <span>{title}{note && <small>{note}</small>}</span>
      {note && <svg className="palWave" viewBox="0 0 66 32" aria-hidden="true" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M3 14v4m6-10v16m6-21v26m6-17v8m6-11v14m6-17v20m6-13v6m6-10v14m6-18v22m6-16v10m6-7v4" />
      </svg>}
      {selected && <Check size={16} aria-hidden="true" />}
    </button>
  );
}

function PalAccountGate({ configured, title, body }: { configured: boolean; title: string; body: string }) {
  return (
    <div className="palAccountGate">
      <LockKeyhole />
      <div><strong>{title}</strong><p>{body}</p>{configured ? <SignInButton /> : <MapDoorLink>Explore the map</MapDoorLink>}</div>
    </div>
  );
}

export default function PalOnboardingScreen({
  step,
  setMode,
  setStep,
  draft,
  setDraft,
  privacy,
  setPrivacy,
  updateAppearance,
  showPalAccountGate,
  configured,
  error,
  signedIn,
  saving,
  createPal,
}: {
  step: number;
  setMode: Dispatch<SetStateAction<"meeting" | "onboarding" | "home">>;
  setStep: Dispatch<SetStateAction<number>>;
  draft: PubPalDraft;
  setDraft: Dispatch<SetStateAction<PubPalDraft>>;
  privacy: PalOnboardingPrivacy;
  setPrivacy: Dispatch<SetStateAction<PalOnboardingPrivacy>>;
  updateAppearance: (patch: Partial<PubPalAppearance>) => void;
  showPalAccountGate: boolean;
  configured: boolean;
  error: string | null;
  signedIn: boolean;
  saving: boolean;
  createPal: () => Promise<void>;
}) {
  const [nameIndex, setNameIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [step]);
  const setName = (name: string) => setDraft((current) => ({ ...current, name }));
  return (
    <main id="main" className="palExperience palOnboarding" data-step={step}>
      <div className="palTopbar">
        <button type="button" onClick={() => step <= PAL_FIRST_STEP ? setMode("meeting") : setStep((current) => current - 1)}><ArrowLeft size={16} /> Back</button>
        <span>{step} of {PAL_STEP_COUNT}</span>
        <Link href="/pal/chat" prefetch={false}>Ask in writing</Link>
      </div>
      <section className="palSetup" aria-labelledby="pal-step-title">
        <h1 id="pal-step-title" ref={heading} tabIndex={-1}>
          {["Choose your Pub Pal", "Choose its look", "Choose a voice.", "You decide what stays."][step - 1]}
        </h1>
        <PalCard draft={draft} step={step} change={updateAppearance} />
        <div className="palStep" key={step}>
          {step === 1 && (
            <>
              {showPalAccountGate && <PalAccountGate configured={configured} title="Pub Pal needs an account" body="Sign in now or set it up first. Your choices stay on this device until you sign in." />}
              <div className="palCast" role="group" aria-label="Pub Pals">
                {PAL_ONBOARDING_SPECIES.map((species) => (
                  <button key={species} type="button" aria-pressed={draft.appearance.species === species} onClick={() => updateAppearance({ species })}>
                    <PubPalMascot species={species} decorative size={40} />
                    <span className="palCastLabel">{speciesCopy[species].title} {speciesCopy[species].note}</span>
                  </button>
                ))}
              </div>
              <label className="palField">
                <span>Name</span>
                <input value={draft.name} maxLength={32} autoComplete="off" placeholder="Any name you like" onChange={(event) => setName(event.target.value)} />
              </label>
              <div className="palNameIdeas" role="group" aria-label="Name ideas">
                {names.slice(nameIndex, nameIndex + 3).map((name) => <Chip key={name} onClick={() => setName(name)}>{name}</Chip>)}
                <IconButton variant="ghost" aria-label="More name ideas" onClick={() => setNameIndex((nameIndex + 3) % names.length)}><Shuffle size={ICON_SIZE.control} /></IconButton>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <fieldset>
                <legend>Colour</legend>
                <div className="palChoiceGrid">
                  {SIGNAL_FAMILIES.map((signal) => (
                    <ChoiceButton key={signal} colour={signal} selected={draft.appearance.signalAffinity === signal}
                      title={signalCopy[signal]} onClick={() => updateAppearance({ signalAffinity: signal })} />
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>Material</legend>
                <div className="palChoiceGrid">
                  {(["hologram", "chrome", "glass"] as const).map((material) => (
                    <ChoiceButton key={material} selected={draft.appearance.material === material}
                      title={materialCopy[material]} onClick={() => updateAppearance({ material })} />
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>Accessory</legend>
                <div className="palChoiceGrid">
                  {(["none", "collar", "monocle", "signal-ring"] as const).map((accessory) => (
                    <ChoiceButton key={accessory} selected={draft.appearance.accessory === accessory}
                      title={accessoryCopy[accessory]} onClick={() => updateAppearance({ accessory })} />
                  ))}
                </div>
              </fieldset>
            </>
          )}
          {step === 3 && (
            <>
              {(draft.personality.relationship !== DEFAULT_PAL_DRAFT.personality.relationship ||
                draft.personality.playfulness !== DEFAULT_PAL_DRAFT.personality.playfulness ||
                draft.personality.energy !== DEFAULT_PAL_DRAFT.personality.energy ||
                draft.personality.storytelling !== DEFAULT_PAL_DRAFT.personality.storytelling) ? (
                <p>Character settings do not change replies yet. Your saved choices stay with your Pal.</p>
              ) : null}
              <fieldset>
                <legend className="palCastLabel">Voice</legend>
                <div className="palChoiceList">
                  {PAL_VOICES.map((voice) => (
                    <ChoiceButton key={voice} selected={draft.voice.id === voice} title={voice.charAt(0).toUpperCase() + voice.slice(1)}
                      note={voiceCopy[voice]} onClick={() => setDraft((current) => ({ ...current, voice: { ...current.voice, id: voice } }))} />
                  ))}
                </div>
              </fieldset>
              <p>If this voice isn&apos;t available, your Pal uses its default voice.</p>
            </>
          )}
          {step === 4 && (
            <>
              <p>Pal can suggest facts to remember. You approve each one. Audio and transcripts stay out of memory.</p>
              <label className="palToggleRow">
                <input type="checkbox" checked={privacy.proposeMemories} onChange={(event) => setPrivacy((current) => ({ ...current, proposeMemories: event.target.checked }))} />
                <span><strong>Allow memory proposals</strong><small>{privacy.proposeMemories ? "Show each suggested fact for approval" : "Never suggest facts to remember"}</small></span>
              </label>
              <div className="palPrivacyFacts"><ShieldCheck /><p>You can see, edit or delete any memory. Safety and accuracy checks stay on.</p></div>
              <label className="palToggleRow"><input type="checkbox" checked={privacy.visible} onChange={(event) => setPrivacy((current) => ({ ...current, visible: event.target.checked }))} /><span><strong>Show Pal shortcuts</strong><small>On Home, Plan and Map</small></span></label>
              <label className="palToggleRow"><input type="checkbox" checked={!privacy.muted} onChange={(event) => setPrivacy((current) => ({ ...current, muted: !event.target.checked }))} /><span><strong>Allow voice controls</strong><small>Pal only speaks when you ask.</small></span></label>
              {showPalAccountGate && <PalAccountGate configured={configured} title="Sign in to make this Pal yours" body="Your preview stays on this screen until you sign in. Nothing's saved to an account yet." />}
              {error && <p className="palError" role="alert">{error}</p>}
            </>
          )}
        </div>
        <div className="palOnboardingActions">
          {step < PAL_STEP_COUNT ? (
            <Button size="large" shape="pill" type="button" disabled={step === 1 && !draft.name.trim()} onClick={() => setStep((current) => current + 1)}>Continue<ArrowRight size={16} /></Button>
          ) : signedIn ? (
            <Button size="large" shape="pill" type="button" disabled={saving || !draft.name.trim()} onClick={() => void createPal()}>{saving ? "Creating your Pal" : "Create my Pal"}<Check size={16} /></Button>
          ) : (
            <Button variant="secondary" type="button" onClick={() => setStep(PAL_FIRST_STEP)}>Start over</Button>
          )}
          {step === 1 && <p>Every Pal plans the same way.</p>}
        </div>
      </section>
    </main>
  );
}

"use client";

import CountTurn from "@/components/motion/CountTurn";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, Beer, CalendarDays, ChevronRight, Dices, MapPin, Minus, Plus, Users, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { ComparisonMap } from "@/components/plan/planComparisonMap";
import PlanOwnCrawlSearch from "@/components/plan/PlanOwnCrawlSearch";
import type { PlanNightPlace } from "@/components/map/PlanNightMap";
import { PLAN_EARLY_PEOPLE_CLASS, PLAN_EARLY_PEOPLE_SCRIPT, PLAN_EARLY_ROW_SCRIPT, takePlanEarlyPeople, takePlanEarlyRow } from "@/components/plan/planEarlyChoice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { formatPence } from "@/lib/formatGbp";
import { PLAN_HEADING } from "@/lib/planCopy";
import { londonDateTimeInputToIso, PLAN_ACCESSIBILITY_NEEDS, tonightLondonStartInput } from "@/lib/planIntake";
import { PLAN_NIGHT_BUDGET_HINT, PLAN_NIGHT_MAX_PEOPLE, planNightBudgetPence, planNightWhen, type PlanNightAnswers, type PlanNightArea } from "@/lib/planNight";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { planDayChoices, planTimeChoices } from "@/lib/planWhen";

import "./planNightForm.css";

const PlanNightMap = dynamic(() => import("@/components/map/PlanNightMap"), { ssr: false });

const ROWS = ["start", "time", "people", "budget"] as const;
type Row = (typeof ROWS)[number];
const EDITOR_TITLES: Record<Row, string> = { start: "Choose a pub or area", time: "Date and time", people: "How many people", budget: "Budget each" };
const BUDGET_POUNDS = [15, 20, 25, 30] as const;

function IdeaPreferences({ answers, onChange, busy }: {
  answers: PlanNightAnswers; onChange: (edit: Partial<PlanNightAnswers>) => void; busy: boolean;
}) {
  const needs = answers.accessibilityNeeds ?? [];
  return <div className="planNight__mystery">
    <div className="planNight__field" role="group" aria-label="Total walk between pubs">Total walk between pubs
      <div className="planNight__chips">
        {[...new Set([5, 10, 15, 20, ...(answers.maxWalkMinutes ? [answers.maxWalkMinutes] : [])])].map(minutes => <Chip key={minutes} disabled={busy} aria-pressed={answers.maxWalkMinutes === minutes}
          onClick={() => onChange({ maxWalkMinutes: answers.maxWalkMinutes === minutes ? undefined : minutes })}>≤ {minutes} min</Chip>)}
      </div>
    </div>
    <div className="planNight__field" role="group" aria-label="Access at every pub">Access at every pub
      <div className="planNight__chips">
        {PLAN_ACCESSIBILITY_NEEDS.map(({ id, label }) => <Chip key={id} disabled={busy} aria-pressed={needs.includes(id)}
          onClick={() => onChange({ accessibilityNeeds: needs.includes(id) ? needs.filter(item => item !== id) : [...needs, id] })}>{label}</Chip>)}
      </div>
    </div>
    <label className="planNight__field">Describe your night
      <textarea rows={3} maxLength={500} value={answers.description} disabled={busy} placeholder="A game of pool, close to the Tube"
        onChange={event => onChange({ description: event.target.value })} />
    </label>
  </div>;
}

function Editor({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  return (
    <form className="planNight__editor" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); onDone(); }}>
      {children}
      <Button type="submit" shape="pill" className="planNight__done">Done</Button>
    </form>
  );
}

function TimeEditor({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  const now = new Date();
  const tonight = tonightLondonStartInput(now);
  const pick = (next: string) => { setDraft(next); setRefused(false); };
  return (
    <Editor onDone={() => londonDateTimeInputToIso(draft, new Date()) ? onSave(draft) : setRefused(true)}>
      <div className="planNight__chips" role="group" aria-label="Day">
        {tonight ? <Chip aria-pressed={draft === tonight} onClick={() => pick(tonight)}>{planNightWhen(tonight, now)}</Chip> : null}
        {planDayChoices(draft, now, tonight).map((choice) => (
          <Chip key={choice.value} aria-pressed={choice.chosen} onClick={() => pick(choice.value)}>{choice.label}</Chip>
        ))}
      </div>
      <div className="planNight__chips planNight__chips--times" role="group" aria-label="Time">
        {planTimeChoices(draft, now).map((choice) => (
          <Chip key={choice.value} aria-pressed={choice.chosen} disabled={choice.past} onClick={() => pick(choice.value)}>{choice.label}</Chip>
        ))}
      </div>
      <label className="planNight__field">Another time (London)
        <input id="plan-time" type="datetime-local" value={draft} aria-invalid={refused || undefined} aria-describedby={refused ? "plan-night-time-error" : undefined} onChange={(event) => pick(event.target.value)} />
      </label>
      {refused ? <p id="plan-night-time-error" className="planNight__error" role="alert">Choose a time in the future.</p> : null}
    </Editor>
  );
}

function PeopleEditor({ value, draft: start = null, onSave }: { value: number | null; draft?: number | null; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState(start ?? value ?? 2);
  return (
    <Editor onDone={() => onSave(draft)}>
      <div className="planNight__stepper" role="group" aria-label="People">
        <IconButton type="button" aria-label="One fewer" disabled={draft <= 1} onClick={() => setDraft(draft - 1)}><Minus size={20} aria-hidden="true" /></IconButton>
        <output aria-live="polite"><CountTurn value={draft} /></output>
        <IconButton type="button" aria-label="One more" disabled={draft >= PLAN_NIGHT_MAX_PEOPLE} onClick={() => setDraft(draft + 1)}><Plus size={20} aria-hidden="true" /></IconButton>
      </div>
    </Editor>
  );
}

/**
 * The same editor, painted with the form for a tap before the planner code arrives. Its script holds the count.
 * Plain buttons with the primitives' look, because a Button waits for React before it takes a tap.
 */
function EarlyPeopleEditor({ value, keep }: { value: number; keep: (editor: HTMLDivElement | null) => void }) {
  const icon = (variant: "ghost" | "secondary") => buttonVariants({ variant, size: "icon", shape: "pill", className: "shrink-0" });
  return (
    <>
      <div ref={keep} className={PLAN_EARLY_PEOPLE_CLASS} hidden data-value={value} data-max={PLAN_NIGHT_MAX_PEOPLE} suppressHydrationWarning>
        <div className="planNight__heading">
          <button type="button" className={icon("ghost")} aria-label="Back"><ArrowLeft size={20} aria-hidden="true" /></button>
          <h1 tabIndex={-1}>{EDITOR_TITLES.people}</h1>
        </div>
        <div className="planNight__editor">
          <div className="planNight__stepper" role="group" aria-label="People">
            <button type="button" className={icon("secondary")} aria-label="One fewer" disabled={value <= 1} suppressHydrationWarning><Minus size={20} aria-hidden="true" /></button>
            <output aria-live="polite" suppressHydrationWarning>{value}</output>
            <button type="button" className={icon("secondary")} aria-label="One more" disabled={value >= PLAN_NIGHT_MAX_PEOPLE} suppressHydrationWarning><Plus size={20} aria-hidden="true" /></button>
          </div>
          <button type="button" className={buttonVariants({ shape: "pill", className: "planNight__done" })}>Done</button>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_PEOPLE_SCRIPT }} />
    </>
  );
}

function BudgetEditor({ value, onSave }: { value: number | null; onSave: (value: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value / 100));
  const [refused, setRefused] = useState(false);
  const pick = (next: string) => { setDraft(next); setRefused(false); };
  const save = () => {
    const pence = planNightBudgetPence(draft);
    if (pence === undefined) setRefused(true);
    else onSave(pence);
  };
  return (
    <Editor onDone={save}>
      <div className="planNight__chips" role="group" aria-label="Budget each">
        <Chip aria-pressed={draft === ""} onClick={() => pick("")}>No limit</Chip>
        {BUDGET_POUNDS.map((pounds) => <Chip key={pounds} aria-pressed={draft === String(pounds)} onClick={() => pick(String(pounds))}>£{pounds}</Chip>)}
      </div>
      <label className="planNight__field">Another amount (£)
        <input type="number" inputMode="decimal" min={5} max={500} step="0.5" value={draft} aria-invalid={refused || undefined} aria-describedby={refused ? "plan-night-budget-error" : undefined} onChange={(event) => pick(event.target.value)} />
      </label>
      {refused ? <p id="plan-night-budget-error" className="planNight__error" role="alert">{PLAN_NIGHT_BUDGET_HINT}</p> : null}
    </Editor>
  );
}

/** The first screen of a plan: what we know, four rows to change it, one button. */
export default function PlanNightForm({
  live, busy, pub, areas, answers, startInput, place, londonStreets, pubs, indexStatus, message, notice, more,
  onRetry, onUse, onPub, onChange, onTime, onFind, onPickOwn,
}: {
  /** False until the planner hydrates: the document prints no clock time. */
  live: boolean;
  busy: boolean;
  pub: { venueId: string; venueName: string } | null;
  areas: readonly PlanNightArea[];
  answers: PlanNightAnswers;
  startInput: string;
  place: PlanNightPlace | null;
  londonStreets: boolean;
  pubs: readonly PlanVenueOption[];
  indexStatus: "reading" | "read" | "failed";
  /** Why the last search found nothing. */
  message: ReactNode;
  notice: ReactNode;
  more: ReactNode;
  onRetry: () => void;
  /** The reader's first use, which starts reading the pub list. */
  onUse: () => void;
  onPub: (pub: PlanVenueOption) => void;
  onChange: (edit: Partial<PlanNightAnswers>) => void;
  onTime: (value: string) => void;
  onFind: () => void;
  onPickOwn: () => void;
}) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [comparison, setComparison] = useState<PlanNightPlace | null>();
  const comparing = !editing && comparison !== undefined;
  const mapPlace = comparing ? comparison : place;
  const [peopleDraft, setPeopleDraft] = useState<number | null>(null);
  const returnTo = useRef<Row | null>(null);
  const surpriseButton = useRef<HTMLButtonElement>(null);
  const changingMode = useRef(false);
  const surprise = answers.surprise;
  const choosingIdeas = surprise || answers.ideas || Boolean(answers.maxWalkMinutes || answers.accessibilityNeeds?.length);
  function changeMode(enabled: boolean) {
    changingMode.current = true;
    onUse();
    onChange({ surprise: enabled });
  }
  useLayoutEffect(() => {
    if (!changingMode.current) return;
    changingMode.current = false;
    (surprise ? heading.current : surpriseButton.current)?.focus();
  }, [surprise]);
  const focusAfter = useRef<string | null>(null);
  const earlyPeople = useRef<ReturnType<typeof takePlanEarlyPeople>>(null);
  const earlyHandOff = useRef<number | null | undefined>(undefined);
  // Read as React removes the painted editor, which is before the hydration commit's effects run.
  const keepEarlyPeople = useCallback((editor: HTMLDivElement | null) => {
    if (editor) return () => { earlyPeople.current = takePlanEarlyPeople(editor); };
  }, []);
  useLayoutEffect(() => {
    if (!live) return;
    const people = earlyPeople.current;
    earlyPeople.current = null;
    const pressed = takePlanEarlyRow(root.current);
    const early = ROWS.find((row) => row === pressed && !(row === "people" && people));
    if (pressed === "own") onPickOwn();
    if (people?.open) { returnTo.current = "people"; focusAfter.current = people.focus; setPeopleDraft(people.draft); setEditing("people"); }
    earlyHandOff.current = people ? people.saved : undefined;
    if (early) { onUse(); returnTo.current = early; setEditing(early); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hydration commit only
  }, [live]);
  const latest = useRef({ onUse, onChange });
  useEffect(() => { latest.current = { onUse, onChange }; });
  useEffect(() => {
    if (earlyHandOff.current === undefined) return;
    // After the planner's own first effects, as a tap would be: they would overwrite an earlier change.
    const timer = window.setTimeout(() => {
      const saved = earlyHandOff.current;
      earlyHandOff.current = undefined;
      latest.current.onUse();
      if (saved) latest.current.onChange({ groupSize: saved });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [live]);
  useEffect(() => {
    const control = focusAfter.current;
    focusAfter.current = null;
    if (editing) {
      const same = control ? [...(root.current?.querySelectorAll<HTMLButtonElement>(".planNight__editor button") ?? [])]
        .find((button) => (button.getAttribute("aria-label") ?? button.textContent) === control && !button.disabled) : null;
      (same ?? heading.current)?.focus();
    } else if (returnTo.current) root.current?.querySelector<HTMLElement>(`[data-night-row="${returnTo.current}"]`)?.focus();
  }, [editing, peopleDraft]);

  const open = (row: Row) => { onUse(); returnTo.current = row; setPeopleDraft(null); setEditing(row); };
  const close = () => setEditing(null);
  const area = areas.find(({ slug }) => slug === answers.area);
  const eastLondon = answers.ideas && /\beast london\b/i.test(answers.description) && !/\b(?:north|south)[ -]east london\b/i.test(answers.description)
    && areas.some(item => item.slug === "shoreditch");
  const options = eastLondon ? areas.filter(item => ["shoreditch", "dalston", "canary-wharf"].includes(item.slug)) : areas;
  const start = pub?.venueName ? `Start at ${pub.venueName}` : pub ? "Start at this pub" : area ? `Start in ${area.name}` : null;
  const rows: { row: Row; icon: LucideIcon; value: string | null; ask: string }[] = [
    { row: "start", icon: MapPin, value: start, ask: eastLondon ? "Where in East London?" : "Choose a pub or area" },
    { row: "time", icon: CalendarDays, value: live ? planNightWhen(startInput) : "\u00a0", ask: "Pick a time" },
    { row: "people", icon: Users, value: answers.groupSize === null ? null : answers.groupSize === 1 ? "1 person" : `${answers.groupSize} people`, ask: "How many people" },
    { row: "budget", icon: Beer, value: answers.budgetLimitPence === null ? null : `Up to ${formatPence(answers.budgetLimitPence).replace(/\.00$/, "")} each`, ask: "Set a budget" },
  ];

  function goBack() {
    if (window.history.length > 1) router.back();
    else router.push("/map");
  }

  return (
    <div ref={root} className="planNight" suppressHydrationWarning onKeyDown={(event) => {
      if (editing && event.key === "Escape") { event.stopPropagation(); close(); }
      else if (surprise && !busy && event.key === "Escape") { event.stopPropagation(); changeMode(false); }
    }}>
      <div className="planNight__map" data-streets={live && londonStreets && !comparing ? "" : undefined}>
        {mapPlace ? <PlanNightMap place={mapPlace} /> : null}
        {londonStreets && !comparing && !place ? <a className="planNight__credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> : null}
      </div>
      <IconButton type="button" className="planNight__close" aria-label="Close and go back" onClick={goBack}><X size={20} aria-hidden="true" /></IconButton>
      <section className="planNight__sheet" aria-labelledby="plan-night-title" data-editing={editing ?? undefined}>
        <div className="planNight__heading">
          {editing || surprise ? <IconButton type="button" variant="ghost" aria-label="Back" disabled={busy} onClick={editing ? close : () => changeMode(false)}><ArrowLeft size={20} aria-hidden="true" /></IconButton> : null}
          <h1 id="plan-night-title" ref={heading} tabIndex={-1}>{editing ? EDITOR_TITLES[editing] : surprise ? "Mystery night" : answers.ideas ? "Night ideas" : PLAN_HEADING}</h1>
        </div>
        {editing === "start" ? (
          <div className="planNight__editor">
            <PlanOwnCrawlSearch starting pubs={pubs} selected={new Set(pub ? [pub.venueId] : [])} indexStatus={indexStatus} onRetry={onRetry}
              onPick={(next) => { onPub(next); close(); }} />
            <div className="planNight__chips" role="group" aria-label="Areas">
              {options.map(({ slug, name }) => (
                <Chip key={slug} aria-pressed={!pub && slug === answers.area} onClick={() => { onChange({ area: slug }); close(); }}>{name}</Chip>
              ))}
            </div>
          </div>
        ) : editing === "time" ? <TimeEditor value={startInput} onSave={(value) => { onTime(value); close(); }} />
          : editing === "people" ? <PeopleEditor key={peopleDraft ?? ""} value={answers.groupSize} draft={peopleDraft} onSave={(groupSize) => { onChange({ groupSize }); close(); }} />
          : editing === "budget" ? <BudgetEditor value={answers.budgetLimitPence} onSave={(budgetLimitPence) => { onChange({ budgetLimitPence }); close(); }} />
          : null}
        {live ? null : <EarlyPeopleEditor value={answers.groupSize ?? 2} keep={keepEarlyPeople} />}
        <div className="planNight__body" hidden={editing !== null}>
          {notice}
          {surprise && <p>See the first pub now. Reveal the rest as you go, or see them all before you save.</p>}
          <div className="planNight__rows">
            {rows.map(({ row, icon: Icon, value, ask }) => (
              <button key={row} type="button" data-night-row={row} disabled={live && busy} onClick={() => open(row)}>
                <Icon size={ICON_SIZE.inline} aria-hidden="true" />
                <span data-unset={value === null ? "" : undefined} suppressHydrationWarning={row === "people"}>{value ?? ask}</span>
                <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
              </button>
            ))}
          </div>
          <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_ROW_SCRIPT }} />
          {choosingIdeas ? <IdeaPreferences answers={answers} onChange={onChange} busy={busy} />
            : <ComparisonMap value={setComparison}>{more}</ComparisonMap>}
        </div>
        <div className="planNight__actions" hidden={editing !== null}>
          {message}
          <Button type="button" shape="pill" size="large" data-night-row="start" aria-busy={busy || undefined} disabled={live && busy} onClick={() => start ? onFind() : open("start")}>{busy ? "Finding pubs…" : surprise ? "Preview my night" : choosingIdeas ? "Compare nights" : pub ? "Build a crawl" : "Find pubs"}</Button>
          {!surprise && <div className="planNight__choices">
            <Button type="button" variant="ghost" shape="pill" data-night-row="own" disabled={live && busy} onClick={onPickOwn}>Pick pubs</Button>
            <Button ref={surpriseButton} type="button" variant="ghost" shape="pill" disabled={!live || busy} onClick={() => changeMode(true)}><Dices size={ICON_SIZE.inline} aria-hidden="true" /> Surprise me</Button>
          </div>}
        </div>
      </section>
    </div>
  );
}

/** Under More options once there is a start. The main button sends the words with the rest. */
export function PlanNightDescription({ value, disabled, onChange, onSubmit }: {
  value: string; disabled: boolean; onChange: (value: string) => void; onSubmit: () => void;
}) {
  return (
    <label className="planNight__field">Describe your night
      <input value={value} maxLength={500} disabled={disabled} placeholder="Quiet, with a garden" onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onSubmit(); } }} />
    </label>
  );
}

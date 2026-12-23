"use client";

import { ArrowLeft, Beer, CalendarDays, ChevronRight, MapPin, Minus, Plus, Users, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import PlanOwnCrawlSearch from "@/components/plan/PlanOwnCrawlSearch";
import type { PlanNightPlace } from "@/components/plan/PlanNightMap";
import { PLAN_EARLY_ROW_SCRIPT, takePlanEarlyRow } from "@/components/plan/planEarlyChoice";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { formatPence } from "@/lib/formatGbp";
import { PLAN_HEADING } from "@/lib/planCopy";
import { londonDateTimeInputToIso, tonightLondonStartInput } from "@/lib/planIntake";
import { PLAN_NIGHT_BUDGET_HINT, PLAN_NIGHT_MAX_PEOPLE, planNightBudgetPence, planNightWhen, type PlanNightAnswers, type PlanNightArea } from "@/lib/planNight";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { planDayChoices, planTimeChoices } from "@/lib/planWhen";

import "./planNightForm.css";

const PlanNightMap = dynamic(() => import("@/components/plan/PlanNightMap"), { ssr: false });

const ROWS = ["start", "time", "people", "budget"] as const;
type Row = (typeof ROWS)[number];
const EDITOR_TITLES: Record<Row, string> = { start: "Choose a pub or area", time: "Date and time", people: "How many people", budget: "Budget each" };
const BUDGET_POUNDS = [15, 20, 25, 30] as const;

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
  const tonight = tonightLondonStartInput();
  const pick = (next: string) => { setDraft(next); setRefused(false); };
  return (
    <Editor onDone={() => londonDateTimeInputToIso(draft, new Date()) ? onSave(draft) : setRefused(true)}>
      <div className="planNight__chips" role="group" aria-label="Day">
        {tonight ? <Chip aria-pressed={draft === tonight} onClick={() => pick(tonight)}>{planNightWhen(tonight)}</Chip> : null}
        {planDayChoices(draft).filter((choice) => !tonight || choice.label !== "Tonight").map((choice) => (
          <Chip key={choice.value} aria-pressed={choice.chosen && draft !== tonight} onClick={() => pick(choice.value)}>{choice.label}</Chip>
        ))}
      </div>
      <div className="planNight__chips planNight__chips--times" role="group" aria-label="Time">
        {planTimeChoices(draft).map((choice) => (
          <Chip key={choice.value} aria-pressed={choice.chosen} disabled={choice.past} onClick={() => pick(choice.value)}>{choice.label}</Chip>
        ))}
      </div>
      <label className="planNight__field">Another time (London)
        <input id="plan-time" type="datetime-local" value={draft} aria-invalid={refused || undefined} aria-describedby={refused ? "plan-night-time-error" : undefined} onChange={(event) => pick(event.target.value)} />
      </label>
      {refused ? <p id="plan-night-time-error" className="planNight__error" role="alert">Choose a time that has not passed.</p> : null}
    </Editor>
  );
}

function PeopleEditor({ value, onSave }: { value: number | null; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState(value ?? 2);
  return (
    <Editor onDone={() => onSave(draft)}>
      <div className="planNight__stepper" role="group" aria-label="People">
        <IconButton type="button" aria-label="One fewer" disabled={draft <= 1} onClick={() => setDraft(draft - 1)}><Minus size={20} aria-hidden="true" /></IconButton>
        <output aria-live="polite">{draft}</output>
        <IconButton type="button" aria-label="One more" disabled={draft >= PLAN_NIGHT_MAX_PEOPLE} onClick={() => setDraft(draft + 1)}><Plus size={20} aria-hidden="true" /></IconButton>
      </div>
    </Editor>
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
  const returnTo = useRef<Row | null>(null);
  useLayoutEffect(() => {
    if (!live) return;
    const pressed = takePlanEarlyRow(root.current);
    const early = ROWS.find((row) => row === pressed);
    if (pressed === "own") onPickOwn();
    if (early) { onUse(); setEditing(early); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hydration commit only
  }, [live]);
  useEffect(() => {
    if (editing) heading.current?.focus();
    else if (returnTo.current) root.current?.querySelector<HTMLElement>(`[data-night-row="${returnTo.current}"]`)?.focus();
  }, [editing]);

  const open = (row: Row) => { onUse(); returnTo.current = row; setEditing(row); };
  const close = () => setEditing(null);
  const area = areas.find(({ slug }) => slug === answers.area);
  const start = pub?.venueName ? `Start at ${pub.venueName}` : pub ? "Start at this pub" : area ? `Start in ${area.name}` : null;
  const rows: { row: Row; icon: LucideIcon; value: string | null; ask: string }[] = [
    { row: "start", icon: MapPin, value: start, ask: "Choose a pub or area" },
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
    }}>
      <div className="planNight__map" data-streets={live && londonStreets ? "" : undefined}>
        {place ? <PlanNightMap place={place} /> : null}
        {londonStreets && !place ? <a className="planNight__credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> : null}
      </div>
      <IconButton type="button" className="planNight__close" aria-label="Close and go back" onClick={goBack}><X size={20} aria-hidden="true" /></IconButton>
      <section className="planNight__sheet" aria-labelledby="plan-night-title" data-editing={editing ?? undefined}>
        <div className="planNight__heading">
          {editing ? <IconButton type="button" variant="ghost" aria-label="Back" onClick={close}><ArrowLeft size={20} aria-hidden="true" /></IconButton> : null}
          <h1 id="plan-night-title" ref={heading} tabIndex={-1}>{editing ? EDITOR_TITLES[editing] : PLAN_HEADING}</h1>
        </div>
        {editing === "start" ? (
          <div className="planNight__editor">
            <PlanOwnCrawlSearch starting pubs={pubs} selected={new Set(pub ? [pub.venueId] : [])} indexStatus={indexStatus} onRetry={onRetry}
              onPick={(next) => { onPub(next); close(); }} />
            <div className="planNight__chips" role="group" aria-label="Areas">
              {areas.map(({ slug, name }) => (
                <Chip key={slug} aria-pressed={!pub && slug === answers.area} onClick={() => { onChange({ area: slug }); close(); }}>{name}</Chip>
              ))}
            </div>
          </div>
        ) : editing === "time" ? <TimeEditor value={startInput} onSave={(value) => { onTime(value); close(); }} />
          : editing === "people" ? <PeopleEditor value={answers.groupSize} onSave={(groupSize) => { onChange({ groupSize }); close(); }} />
          : editing === "budget" ? <BudgetEditor value={answers.budgetLimitPence} onSave={(budgetLimitPence) => { onChange({ budgetLimitPence }); close(); }} />
          : null}
        <div className="planNight__body" hidden={editing !== null}>
          {notice}
          <div className="planNight__rows">
            {rows.map(({ row, icon: Icon, value, ask }) => (
              <button key={row} type="button" data-night-row={row} disabled={live && busy} onClick={() => open(row)}>
                <Icon size={22} aria-hidden="true" />
                <span data-unset={value === null ? "" : undefined}>{value ?? ask}</span>
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            ))}
          </div>
          <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_ROW_SCRIPT }} />
          {more}
        </div>
        <div className="planNight__actions" hidden={editing !== null}>
          {message}
          <Button type="button" shape="pill" size="large" data-night-row="start" aria-busy={busy || undefined} disabled={live && busy} onClick={() => start ? onFind() : open("start")}>{busy ? "Finding pubs…" : "Find pubs"}</Button>
          <Button type="button" variant="ghost" shape="pill" data-night-row="own" disabled={live && busy} onClick={onPickOwn}>Pick your own pubs</Button>
        </div>
      </section>
    </div>
  );
}

/** Under More options once there is a start. Find pubs sends the words with the rest. */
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

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { PenLine } from "lucide-react";

import { NightNote } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { NightWords, WordChoice, WordSource } from "@/lib/recapNightWords";

const HEADING: Record<WordSource, string> = {
  device: "On this device",
  account: "Saved to your account",
  plan: "No notes",
};

type Props = {
  blank: PendingPlanRecap;
  choices: WordChoice[];
  busy: boolean;
  onChoose: (words: NightWords) => void;
};

/** The night's name and what was typed at each pub. */
function Words({ blank, words }: { blank: PendingPlanRecap; words: NightWords }) {
  const notes = blank.stops.map((stop, index) => ({ pub: stop.venueName, note: words.captions[index] })).filter((item) => item.note);
  return (
    <dl className="recapWords__list">
      <div><dt>Name</dt><dd>{words.title || blank.title}</dd></div>
      {notes.map((item) => <div key={item.pub}><dt>{item.pub}</dt><dd>{item.note}</dd></div>)}
      {notes.length ? null : <div><dt>Notes</dt><dd>None</dd></div>}
    </dl>
  );
}

function Choice({ blank, choice, busy, action, onChoose }: Omit<Props, "choices"> & { choice: WordChoice; action: string }) {
  const heading = useId();
  return (
    <section className="recapWords__choice" aria-labelledby={heading}>
      <h3 id={heading}>{HEADING[choice.from]}</h3>
      <Words blank={blank} words={choice.words} />
      <Button type="button" variant="secondary" disabled={busy} aria-describedby={heading} onClick={() => onChoose(choice.words)}>{action}</Button>
    </section>
  );
}

const fromDevice = (choices: WordChoice[]) => choices.some((choice) => choice.from === "device");

/** Asked before the first save, when this device holds words that the account does not. */
export function RecapWordChoice({ blank, choices, busy, onChoose, onCancel }: Props & { onCancel: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="recapWords">
      <h2 ref={title} tabIndex={-1}>Which notes do you want to keep?</h2>
      <p>The notes on this device are not on your account. Someone else who used this browser may have typed them. Nothing is saved until you choose.</p>
      {choices.map((choice) => (
        <Choice key={choice.from} blank={blank} choice={choice} busy={busy} onChoose={onChoose}
          action={choice.from === "plan" ? "Keep the night without notes" : "Keep these notes"} />
      ))}
      <button type="button" className="nightAction" disabled={busy} onClick={onCancel}>Not now</button>
    </div>
  );
}

/** Notes that are not in the kept Memory, with a way to put them there. */
export function RecapWordsLeftOut({ blank, memory, choices, busy, onChoose }: Props & { memory: NightWords | null }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (!memory) {
    return (
      <div className="recapWords">
        <NightNote icon={PenLine}>Your Memory was made, but its pubs and notes did not save.</NightNote>
        {choices.map((choice) => (
          <Choice key={choice.from} blank={blank} choice={choice} busy={busy} onChoose={onChoose}
            action={choice.from === "plan" ? "Add the pubs to my Memory" : "Add the pubs and these notes"} />
        ))}
      </div>
    );
  }
  return (
    <>
      <NightNote icon={PenLine}>Some notes for this night are not in your Memory.</NightNote>
      <button type="button" className="nightAction" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        {open ? "Hide the notes" : "See the notes"}
      </button>
      <div className="recapWords" id={panel} hidden={!open}>
        {fromDevice(choices) ? <p>Someone else who used this browser may have typed the notes on this device.</p> : null}
        <section className="recapWords__choice" aria-labelledby={`${panel}-now`}>
          <h3 id={`${panel}-now`}>In your Memory now</h3>
          <Words blank={blank} words={memory} />
        </section>
        {choices.map((choice) => (
          <Choice key={choice.from} blank={blank} choice={choice} busy={busy} onChoose={onChoose} action="Replace my Memory’s notes with these" />
        ))}
      </div>
    </>
  );
}

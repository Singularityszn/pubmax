"use client";

import { useEffect, useId, useRef, useState } from "react";
import { BookCheck, Cloud, PenLine, Smartphone } from "lucide-react";

import { NightNote } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { NightWords, WordChoice } from "@/lib/recapNightWords";

const HEADING = {
  memory: "Saved in Memories",
  device: "Draft on this device",
  account: "Account draft",
  plan: "No notes",
};

const ICON = { memory: BookCheck, account: Cloud, device: Smartphone, plan: PenLine };

type Props = {
  blank: PendingPlanRecap;
  choices: WordChoice[];
  busy: boolean;
  onChoose: (words: NightWords) => void;
};

/** The night's name and what was typed at each pub. */
function Words({ blank, words }: { blank: PendingPlanRecap; words: NightWords }) {
  const notes = blank.stops.map((stop, index) => ({ index, pub: stop.venueName, note: words.captions[index] })).filter((item) => item.note);
  return (
    <dl className="recapWords__list">
      <div><dt>Name</dt><dd>{words.title || blank.title}</dd></div>
      {notes.map((item) => <div key={item.index}><dt>{item.pub}</dt><dd>{item.note}</dd></div>)}
      {notes.length ? null : <div><dt>Notes</dt><dd>None</dd></div>}
    </dl>
  );
}

function ReadOnlyNotes({ blank, words, from }: { blank: PendingPlanRecap; words: NightWords; from: keyof typeof HEADING }) {
  const heading = useId();
  const Icon = ICON[from];
  return (
    <section className="recapWords__copy" aria-labelledby={heading}>
      <h3 id={heading}><Icon size={16} aria-hidden="true" />{HEADING[from]}</h3>
      <Words blank={blank} words={words} />
      {from === "device" ? <p>Someone else may have written this draft on your device.</p> : null}
    </section>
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

/** Saved notes and drafts stay separate. Only a Memory with no pubs can be repaired. */
export function RecapWordsLeftOut({ blank, memory, choices, busy, onRepair }: Omit<Props, "onChoose"> & {
  memory: NightWords | null;
  onRepair: (words: NightWords) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (!memory) {
    return (
      <div className="recapWords">
        <NightNote icon={PenLine}>Your Memory has no pubs yet. Adding them keeps its saved name.</NightNote>
        {fromDevice(choices) ? <p>Someone else may have written the draft on this device.</p> : null}
        {choices.map((choice) => (
          <Choice key={choice.from} blank={blank} choice={choice} busy={busy} onChoose={onRepair}
            action={choice.from === "plan" ? "Add the pubs to my Memory" : "Add the pubs and these notes"} />
        ))}
      </div>
    );
  }
  return (
    <>
      <NightNote icon={PenLine}>You have other notes for this night.</NightNote>
      <button type="button" className="nightAction" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        {open ? "Hide the notes" : "See the notes"}
      </button>
      <div className="recapWords" id={panel} hidden={!open}>
        <ReadOnlyNotes blank={blank} from="memory" words={memory} />
        {choices.map((choice) => (
          <ReadOnlyNotes key={choice.from} blank={blank} {...choice} />
        ))}
      </div>
    </>
  );
}

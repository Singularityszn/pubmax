"use client";

import { useId, useState, type ReactNode } from "react";

import { Chip } from "@/components/ui/chip";
import { planDayChoices, planEndLabel, planStartLabel, planTimeChoices } from "@/lib/planWhen";

import "./planWhen.css";

/**
 * The create sheet's Start and End rows. Start opens day and time chips, and
 * the exact field for any other time. End is the time the route itself gives.
 * It is not stored: the plan keeps a start only.
 */
export default function PlanWhen({ startInput, live, stopCount, walkMinutes, disabled, invalid, onChange, children }: {
  startInput: string;
  /** False until the page is live, so the server and the first paint print no clock time. */
  live: boolean;
  stopCount: number;
  walkMinutes: number | null;
  disabled: boolean;
  invalid: boolean;
  onChange: (startInput: string) => void;
  /** The exact date and time field. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const panelId = useId();
  const shown = open || invalid;
  const chips = (label: string, choices: ReturnType<typeof planDayChoices>) => (
    <div className="planWhen__chips" role="group" aria-label={label}>
      {choices.map((choice) => (
        <Chip key={choice.value} aria-pressed={choice.chosen} disabled={disabled || choice.past} onClick={() => onChange(choice.value)}>
          {choice.label}
        </Chip>
      ))}
    </div>
  );
  return (
    <div className="planWhen">
      <div className="planWhen__rows">
        <button type="button" className="planWhen__row" aria-expanded={shown} aria-controls={panelId} disabled={disabled} onClick={() => setOpen(!shown)}>
          <span className="planWhen__dot" aria-hidden="true" />
          <span className="planWhen__name">Start</span>
          <span className="planWhen__value">{live ? planStartLabel(startInput) ?? "Pick a time" : "\u00a0"}</span>
        </button>
        <p className="planWhen__row">
          <span className="planWhen__dot" data-end="true" aria-hidden="true" />
          <span className="planWhen__name">End</span>
          <span className="planWhen__value">{live ? planEndLabel(startInput, stopCount, walkMinutes) ?? "–" : "\u00a0"}</span>
        </p>
      </div>
      <div id={panelId} className="planWhen__pick" hidden={!shown}>
        {live ? chips("Day", planDayChoices(startInput)) : null}
        {live ? chips("Time", planTimeChoices(startInput)) : null}
        <button type="button" className="planWhen__custom" aria-expanded={custom || invalid} onClick={() => setCustom(!custom)}>Pick another time</button>
        <div hidden={!custom && !invalid}>{children}</div>
      </div>
    </div>
  );
}

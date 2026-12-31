"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { momentHref } from "@/components/nav/navigationModel";
import { Button } from "@/components/ui/button";
import type { PlanClue } from "@/lib/planClues";

import "./planClueHunt.css";

type ClueState = "revealed" | "skipped";

export type PlanClueHuntProps = {
  planId: string;
  clues: readonly PlanClue[];
  onDisable: () => void;
};

/** The loader keys this component to the current member, account and route. */
export default function PlanClueHunt({ planId, clues, onDisable }: PlanClueHuntProps) {
  const headingId = useId();
  const [answers, setAnswers] = useState<Record<string, ClueState>>({});
  const skippedAll = clues.length > 0 && clues.every((clue) => answers[clue.id] === "skipped");
  const finished = clues.filter((clue) => answers[clue.id] !== undefined).length;
  return (
    <section className="planClues" aria-labelledby={headingId}>
      <h3 id={headingId}>London clues</h3>
      <p className="planClues__note">You may not see each place from the path.</p>
      <p className="planClues__note">Your answers clear when you reload.</p>
      <p role="status">{skippedAll ? "All clues skipped." : `${finished} of ${clues.length} clues finished.`}</p>
      <ul className="planClues__list">
        {clues.map((clue, index) => {
          const answerId = `${headingId}-answer-${index}`;
          const state = answers[clue.id];
          return (
            <li className="planClues__item" key={clue.id}>
              <p className="planClues__leg">Between stops {clue.fromIndex + 1} and {clue.toIndex + 1}</p>
              <h4>Clue {index + 1}</h4>
              <p>{clue.question}</p>
              {state === "skipped" ? <p>Skipped.</p> : (
                <div className="planClues__actions">
                  <Button variant="secondary" aria-expanded={state === "revealed"} aria-controls={answerId}
                    onClick={() => setAnswers((current) => ({ ...current, [clue.id]: "revealed" }))}>
                    {state === "revealed" ? "Answer revealed" : `Reveal answer ${index + 1}`}
                  </Button>
                  <Button variant="ghost" onClick={() => setAnswers((current) => ({ ...current, [clue.id]: "skipped" }))}>
                    Skip clue {index + 1}
                  </Button>
                </div>
              )}
              <div id={answerId} hidden={state !== "revealed"}>
                <p><strong>{clue.answer}</strong></p>
                <p>{clue.fact}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <details>
        <summary>All answers</summary>
        <ul>
          {clues.map((clue) => <li key={clue.id}><strong>{clue.answer}.</strong> {clue.fact}{" "}<a href={clue.source.url} target="_blank" rel="noopener noreferrer">{clue.source.label}</a></li>)}
        </ul>
      </details>
      <div className="planClues__actions">
        <Link<string> prefetch={false} href={momentHref(`/plan/${encodeURIComponent(planId)}`)}>Save a photo</Link>
        <Button variant="ghost" onClick={onDisable}>Turn off clues</Button>
      </div>
    </section>
  );
}

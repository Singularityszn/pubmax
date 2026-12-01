"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { londonMatchTime, type MatchFixture } from "@/lib/sport/matchDay";

import "./matchFixturePicker.css";

export default function MatchFixturePicker({ value, onChange, disabled }: {
  value: string;
  onChange: (key: string) => void;
  disabled: boolean;
}) {
  const [fixtures, setFixtures] = useState<MatchFixture[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/plans/shortlist?fixtures", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Fixtures unavailable");
        const result = await response.json() as { fixtures: MatchFixture[] };
        if (!controller.signal.aborted) setFixtures(result.fixtures);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  if (failed) return <p role="status">Could not check fixtures. <button type="button" onClick={() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }}>Try again</button></p>;
  if (!fixtures?.length) return <p role="status">{fixtures ? "No upcoming football fixtures are listed." : "Checking fixtures…"}</p>;
  const selected = fixtures.find((row) => row.key === value);
  return <>
    <label>Football fixture
      <span className="matchFixtureControl">
        <span aria-hidden="true">{selected?.title ?? "Choose a match"}</span>
        <ChevronDown size={16} aria-hidden="true" />
        <select name="fixture" required value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
          <option value="" disabled>Choose a match</option>
          {fixtures.map((row) => <option key={row.key} value={row.key}>
            {row.title} · {londonMatchTime.format(new Date(row.kickoff))}
          </option>)}
        </select>
      </span>
    </label>
    {selected ? <p>Kick-off {londonMatchTime.format(new Date(selected.kickoff))} London time · <a href={selected.source.url}>{selected.source.label}</a></p> : null}
  </>;
}

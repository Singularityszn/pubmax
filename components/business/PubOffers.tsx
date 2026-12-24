"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import {
  PUB_REWARD_KINDS,
  PUB_REWARD_LABELS,
  PUB_REWARD_MAX_LIVE,
  PUB_REWARD_VISITS,
  type PubReward,
  type PubRewardKind,
} from "@/lib/pubRewards";

const FAILED = "That did not save. Try again.";

/** What this pub gives for visits. The pub picks from a list and types nothing. */
export default function PubOffers({ venueId, rewards, onChange }: {
  venueId: string;
  rewards: readonly PubReward[];
  onChange: () => void;
}) {
  const left = PUB_REWARD_KINDS.filter((kind) => !rewards.some((reward) => reward.kind === kind));
  const [picked, setPicked] = useState<PubRewardKind>("snack");
  const [visits, setVisits] = useState(5);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = left.includes(picked) ? picked : left[0];

  async function save(method: "POST" | "DELETE", body: object) {
    setSaving(true);
    setError(null);
    try {
      const response = await authedActionFetch("/api/business/rewards", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, ...body }),
      }, { requiresIdentity: true });
      if (response.ok) {
        setAdding(false);
        onChange();
      }
      else setError(errorMessageFrom(await response.json().catch(() => ({})), FAILED));
    } catch {
      setError(FAILED);
    }
    setSaving(false);
  }

  return (
    <section className="businessOffers" aria-labelledby="business-offers">
      <h2 id="business-offers">Rewards</h2>
      {rewards.length > 0 ? (
        <ul>
          {rewards.map((reward) => (
            <li key={reward.id}>
              <span>{reward.visits} visits: {PUB_REWARD_LABELS[reward.kind]}</span>
              <button
                type="button"
                className="businessLink"
                aria-label={`Remove ${PUB_REWARD_LABELS[reward.kind]}`}
                disabled={saving}
                onClick={() => void save("DELETE", { id: reward.id })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : <p>Bring people back. Guests show a code at your bar, you confirm it, and their visits earn this.</p>}
      {rewards.length >= PUB_REWARD_MAX_LIVE || !kind ? null : rewards.length > 0 && !adding ? (
        <button type="button" className="businessLink" onClick={() => setAdding(true)}>Add another reward</button>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void save("POST", { kind, visits }); }}>
          <label className="businessField">
            Give
            <select value={kind} onChange={(event) => setPicked(event.target.value as PubRewardKind)}>
              {left.map((key) => <option key={key} value={key}>a {PUB_REWARD_LABELS[key]}</option>)}
            </select>
          </label>
          <label className="businessField">
            After
            <select value={visits} onChange={(event) => setVisits(Number(event.target.value))}>
              {PUB_REWARD_VISITS.map((count) => <option key={count} value={count}>{count} visits</option>)}
            </select>
          </label>
          <Button shape="pill" type="submit" variant="secondary" size="large" disabled={saving}>Add reward</Button>
        </form>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
